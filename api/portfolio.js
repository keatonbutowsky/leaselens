// POST /api/portfolio  { question, history }  -> NDJSON stream: retrieval-augmented answer across the lease library
import { library, client, baseParams, readBody, sendJson, rateLimit, apiErrorMessage, mapCitationBlocks, retrieve } from "./_lib.js";

const PORTFOLIO_SYSTEM = `You are LeaseLens Portfolio, answering an owner's questions across a portfolio of commercial leases. You receive (1) a portfolio table with the abstracted key terms of every lease, and (2) clause excerpts retrieved from the full lease texts for this question.

Rules:
- Cite the supporting text for every factual claim. Prefer the full-text clause excerpts to confirm a term; use the table for comparisons and totals.
- Refer to each lease by tenant and city (for example "Inogen, Goleta CA").
- If the material does not cover a lease or term, say it was not found in the retrieved clauses. Do not assume a term is absent from a lease just because no excerpt shows it.
- For multi-lease answers use a short bulleted list, one lease per bullet. Keep the whole answer under 200 words unless the user asks for detail.
- Plain English for a non-lawyer. No legal advice. If the question is unrelated to these leases or commercial leasing, say in one sentence that you can only answer portfolio lease questions.`;

let _table = null;
function portfolioTable() {
  if (_table) return _table;
  const lib = library();
  const keyFields = ["landlord", "tenant", "premises", "rentable_sf", "initial_term", "expiration", "base_rent", "escalations", "free_rent", "lease_structure", "expense_caps", "security_deposit", "letter_of_credit", "guaranty_terms", "renewal_options", "termination_option", "assignment_sublet", "expansion_rofr", "exclusive_use", "co_tenancy", "holdover", "landlord_repairs", "parking"];
  let text = "";
  const rows = [];
  for (const m of lib.index) {
    const l = lib.leases[m.id];
    const a = l.abstract;
    const start = text.length;
    let row = `LEASE: ${m.title}\nlease_id: ${m.id} | type: ${m.property_type} | city: ${m.city || "?"}, ${m.state || "?"}\n`;
    if (a) {
      row += `summary: ${a.one_line}\n`;
      for (const k of keyFields) {
        const f = a.fields.find((x) => x.key === k);
        if (f) row += `${f.label}: ${f.value}\n`;
      }
      if (a.flags?.length) row += `Owner red flags: ${a.flags.map((f) => `${f.title} (${f.severity})`).join("; ")}\n`;
    }
    row += "\n";
    text += row;
    rows.push({ id: m.id, start, end: text.length });
  }
  _table = { text, rows };
  return _table;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST." });
  if (!process.env.ANTHROPIC_API_KEY) return sendJson(res, 503, { error: "The AI service is not configured on this deployment yet." });
  if (!rateLimit(req, "portfolio", 150, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Too many questions in a short time. Please wait a few minutes." });

  const body = await readBody(req);
  const question = String(body.question || "").trim().slice(0, 800);
  if (!question) return sendJson(res, 400, { error: "Please type a question." });
  const lib = library();
  const hist = (Array.isArray(body.history) ? body.history : []).filter((h) => h && h.q && h.a).slice(-3);
  const retrievalQuery = [question, hist.length ? hist[hist.length - 1].q : ""].join(" ");
  const hits = retrieve(retrievalQuery, 12, 3);
  const table = portfolioTable();

  const docs = [
    { type: "document", source: { type: "text", media_type: "text/plain", data: table.text }, title: "Portfolio abstract table", citations: { enabled: true }, cache_control: { type: "ephemeral" } },
    ...hits.map((h) => ({ type: "document", source: { type: "text", media_type: "text/plain", data: h.text }, title: `${lib.leases[h.id].meta.title} (excerpt)`, citations: { enabled: true } })),
  ];
  const docMap = { 0: { kind: "table", title: "Portfolio table" } };
  hits.forEach((h, i) => { docMap[i + 1] = { kind: "lease", leaseId: h.id, offset: h.start, title: lib.leases[h.id].meta.title }; });

  const messages = [];
  const firstQ = hist.length ? hist[0].q : question;
  messages.push({ role: "user", content: [...docs, { type: "text", text: String(firstQ).slice(0, 800) }] });
  for (let i = 0; i < hist.length; i++) {
    messages.push({ role: "assistant", content: String(hist[i].a).slice(0, 4000) });
    messages.push({ role: "user", content: String(i + 1 < hist.length ? hist[i + 1].q : question).slice(0, 800) });
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Accel-Buffering", "no");
  const write = (o) => res.write(JSON.stringify(o) + "\n");
  write({ type: "sources", sources: hits.map((h) => ({ leaseId: h.id, title: lib.leases[h.id].meta.title, start: h.start, end: h.end, score: Math.round(h.score * 10) / 10 })) });
  const t0 = Date.now();
  try {
    const stream = client().beta.messages.stream({ ...baseParams("low"), max_tokens: 8000, system: PORTFOLIO_SYSTEM, messages });
    stream.on("text", (delta) => write({ type: "delta", text: delta }));
    const msg = await stream.finalMessage();
    const blocks = mapCitationBlocks(msg.content, docMap);
    // resolve table citations to the lease row they came from
    for (const b of blocks) for (const c of b.citations) {
      if (c.doc === "table" && c.start != null) {
        const row = table.rows.find((r) => c.start >= r.start && c.start < r.end);
        if (row) c.leaseId = row.id;
      }
    }
    console.log(JSON.stringify({ evt: "portfolio", q: question.slice(0, 200), hits: hits.length, ms: Date.now() - t0, usage: msg.usage }));
    write({ type: "final", blocks, stop: msg.stop_reason, ms: Date.now() - t0 });
  } catch (err) {
    console.error("portfolio error", err?.status, err?.message);
    write({ type: "error", error: apiErrorMessage(err) });
  } finally {
    res.end();
  }
}
