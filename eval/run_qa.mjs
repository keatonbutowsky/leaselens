// Q&A comparison: LeaseLens Ask (through the local dev server) vs a plain-chatbot baseline (same model, lease pasted, no LeaseLens design).
// Start the dev server first. Then: node --env-file=<.env> eval/run_qa.mjs  -> writes eval/qa-results.json
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { library, locateQuote, MODEL } from "../api/_lib.js";

const root = process.cwd();
const base = process.env.LL_BASE || "http://localhost:5173";
const keyDir = path.join(root, "eval", "answer-key");
const lib = library();
const client = new Anthropic({ maxRetries: 2, timeout: 280000 });

const items = [];
for (const f of fs.readdirSync(keyDir).filter((x) => x.endsWith(".json"))) {
  const key = JSON.parse(fs.readFileSync(path.join(keyDir, f), "utf8"));
  for (const q of key.questions || []) items.push({ id: key.id, ...q });
}
console.log(`${items.length} questions`);

async function askLeaseLens(id, question) {
  const t0 = Date.now();
  const r = await fetch(`${base}/api/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leaseId: id, question }) });
  const lines = (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const fin = lines.find((l) => l.type === "final");
  const err = lines.find((l) => l.type === "error") || (fin ? null : { error: `HTTP ${r.status}` });
  if (err) return { error: err.error, ms: Date.now() - t0 };
  const text = fin.blocks.map((b) => b.text).join("");
  const cites = fin.blocks.flatMap((b) => b.citations || []);
  const leaseCites = cites.filter((c) => c.doc === 1 || c.kind === "lease" || c.leaseId === id);
  return { text, citations: cites.length, lease_citations: leaseCites.length, cited_texts: leaseCites.map((c) => c.cited_text).slice(0, 6), ms: Date.now() - t0 };
}

async function askBaseline(id, question) {
  const t0 = Date.now();
  const l = lib.leases[id];
  const msg = await client.messages.stream({
    model: MODEL, max_tokens: 8000, output_config: { effort: "low" },
    messages: [{ role: "user", content: [
      { type: "text", text: `Here is a commercial lease.\n\n<lease>\n${l.text}\n</lease>`, cache_control: { type: "ephemeral" } },
      { type: "text", text: question },
    ] }],
  }).finalMessage();
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  // Does the baseline quote the lease verbatim anywhere? Check every quoted span of 25+ characters.
  const spans = [...text.matchAll(/["“]([^"”]{25,400})["”]/g)].map((m) => m[1]);
  const verified = spans.filter((s) => { const loc = locateQuote(l.text, s); return loc && loc.match === "exact"; }).length;
  return { text, quoted_spans: spans.length, quoted_spans_verified: verified, usage: msg.usage, ms: Date.now() - t0 };
}

const results = [];
for (const it of items) {
  process.stdout.write(`${it.id} | ${it.q.slice(0, 50)} ... `);
  const [ll, bl] = await Promise.all([askLeaseLens(it.id, it.q), askBaseline(it.id, it.q)]);
  results.push({ id: it.id, q: it.q, answerable: it.answerable, gold: it.answer, key_points: it.key_points, leaselens: ll, baseline: bl });
  console.log(`LL ${ll.error ? "ERR " + ll.error : ll.lease_citations + " cites"} | BL ${bl.quoted_spans_verified}/${bl.quoted_spans} verified quotes`);
}
fs.writeFileSync(path.join(root, "eval", "qa-results.json"), JSON.stringify(results, null, 1));
const u = results.reduce((acc, r) => { for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) acc[k] = (acc[k] || 0) + (r.baseline.usage?.[k] || 0); return acc; }, {});
console.log("baseline usage", JSON.stringify(u));
