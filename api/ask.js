// POST /api/ask  { leaseId | (text, title), question, history: [{q, a}] }  -> NDJSON stream with cited answer
import { library, client, baseParams, readBody, sendJson, rateLimit, apiErrorMessage, mapCitationBlocks } from "./_lib.js";

const ASK_SYSTEM = `You are LeaseLens, answering an owner's or asset manager's questions about ONE commercial lease. You receive two documents: the LeaseLens owner-side playbook (market norms and red-flag rules) and the lease itself.

Rules:
- Answer from the lease text and cite the exact lease language for every factual claim. Use the playbook only for market context or risk framing, and say so when you use it.
- Name the lease's section numbers when they are visible.
- If the lease does not address the question, say "The lease does not appear to address this." and point to the closest related clause if there is one. Never fill gaps with typical market terms as if they were in the lease.
- If the question has nothing to do with this lease or commercial leasing, say in one sentence that you can only answer questions about this lease.
- Keep answers short: 2 to 6 sentences, or a short bulleted list when there are several items. Plain English for a non-lawyer. Bold only the key numbers or dates.
- No legal advice. When a question turns on legal interpretation, add one short clause suggesting confirmation with counsel.`;

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST." });
  if (!process.env.ANTHROPIC_API_KEY) return sendJson(res, 503, { error: "The AI service is not configured on this deployment yet." });
  if (!rateLimit(req, "ask", 200, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Too many questions in a short time. Please wait a few minutes." });

  const body = await readBody(req);
  const question = String(body.question || "").trim().slice(0, 800);
  if (!question) return sendJson(res, 400, { error: "Please type a question." });

  const lib = library();
  let text, title;
  const leaseId = body.leaseId || null;
  if (leaseId) {
    const l = lib.leases[leaseId];
    if (!l || !l.text) return sendJson(res, 404, { error: "Lease not found." });
    text = l.text; title = l.meta.title;
  } else {
    text = String(body.text || "");
    title = String(body.title || "Uploaded lease").slice(0, 200);
    if (text.length < 500 || text.length > 400_000) return sendJson(res, 400, { error: "Lease text missing or too long." });
  }

  const docs = [
    { type: "document", source: { type: "text", media_type: "text/plain", data: lib.playbookMd || "Playbook unavailable." }, title: "LeaseLens owner-side playbook", citations: { enabled: true }, cache_control: { type: "ephemeral" } },
    { type: "document", source: { type: "text", media_type: "text/plain", data: text }, title, citations: { enabled: true }, cache_control: { type: "ephemeral" } },
  ];
  const hist = (Array.isArray(body.history) ? body.history : []).filter((h) => h && h.q && h.a).slice(-4);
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
  const t0 = Date.now();
  try {
    const stream = client().beta.messages.stream({ ...baseParams("low"), max_tokens: 8000, system: ASK_SYSTEM, messages });
    stream.on("text", (delta) => write({ type: "delta", text: delta }));
    const msg = await stream.finalMessage();
    const blocks = mapCitationBlocks(msg.content, { 0: { kind: "playbook", title: "Playbook" }, 1: { kind: "lease", leaseId, title } });
    console.log(JSON.stringify({ evt: "ask", leaseId, q: question.slice(0, 200), ms: Date.now() - t0, stop: msg.stop_reason, usage: msg.usage }));
    write({ type: "final", blocks, stop: msg.stop_reason, ms: Date.now() - t0 });
  } catch (err) {
    console.error("ask error", err?.status, err?.message);
    write({ type: "error", error: apiErrorMessage(err) });
  } finally {
    res.end();
  }
}
