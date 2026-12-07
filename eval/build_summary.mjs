// Combine eval results into data/eval/summary.json (About page) and ../deliverables/metrics.json (deck and report).
// node eval/build_summary.mjs
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const rd = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const fsc = rd("eval/field-scores.json");
const qa = rd("eval/qa-results.json");
const grades = rd("eval/qa-grades.json"); // [{id, q, leaselens: "correct"|"partial"|"wrong", baseline: same, note}]
const absDir = path.join(root, "data", "abstracts");
const abs = fs.readdirSync(absDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(absDir, f), "utf8")));

const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(0)}%` : "n/a");
const pct1 = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : "n/a");
const quotes = abs.reduce((s, a) => s + a.stats.quotes, 0);
const verified = abs.reduce((s, a) => s + a.stats.verified, 0);
const exact = fsc.quotes.exact;
const secs = abs.map((a) => a.stats.seconds).sort((x, y) => x - y);
const medSec = secs[Math.floor(secs.length / 2)];
const cost = (u) => ((u.input_tokens || 0) * 4 + (u.output_tokens || 0) * 20 + (u.cache_creation_input_tokens || 0) * 5 + (u.cache_read_input_tokens || 0) * 0.2) / 1e6;
const costs = abs.map((a) => cost(a.stats.usage));
const avgCost = costs.reduce((s, c) => s + c, 0) / costs.length;

const g = (arm, kind) => grades.filter((x) => (kind === "ans" ? x.answerable : !x.answerable));
const ans = grades.filter((x) => x.answerable), unans = grades.filter((x) => !x.answerable);
const count = (list, arm, val) => list.filter((x) => x[arm] === val).length;
const llCited = qa.filter((r) => r.answerable && (r.leaselens.lease_citations || 0) > 0).length;
// The baseline has no citation mechanism: it names sections in prose, so the reader must find each one by hand.
const blCited = 0;
const med = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
const llSec = med(qa.map((r) => r.leaselens.ms)) / 1000, blSec = med(qa.map((r) => r.baseline.ms)) / 1000;

const rows = [
  ["Key terms matching the independent answer key (11 leases, 10 terms each)", `${fsc.correct} of ${fsc.total} (${pct(fsc.correct, fsc.total)})`, "n/a"],
  ["Quoted clauses found word for word in the lease", `${exact} of ${quotes} (${pct1(exact, quotes)})`, "n/a"],
  [`Answerable questions answered correctly (${ans.length})`, `${count(ans, "leaselens", "correct")} of ${ans.length}`, `${count(ans, "baseline", "correct")} of ${ans.length}`],
  [`Answers with clickable citations that open the exact lease passage (${ans.length})`, `${llCited} of ${ans.length}`, `${blCited} of ${ans.length} (sections named in prose)`],
  [`Questions the lease cannot answer, correctly declined (${unans.length})`, `${count(unans, "leaselens", "correct")} of ${unans.length}`, `${count(unans, "baseline", "correct")} of ${unans.length}`],
  ["Median time to answer a question", `${Math.round(llSec)} seconds`, `${Math.round(blSec)} seconds`],
];
const summary = {
  description: "Measured on the 11-lease library. The answer key was built in a separate pass that read each lease directly and never saw LeaseLens output. The baseline is the same model given the same lease with a plain prompt and no LeaseLens design (no schema, citations, or playbook).",
  columns: ["Test", "LeaseLens", "Plain chatbot baseline"],
  rows,
  notes: `Median abstract time ${Math.round(medSec)} seconds; average model cost $${avgCost.toFixed(2)} per abstract at list prices.`,
};
fs.mkdirSync(path.join(root, "data", "eval"), { recursive: true });
fs.writeFileSync(path.join(root, "data", "eval", "summary.json"), JSON.stringify(summary, null, 1));

const tableHtml = `<p class="cap">Table 1. Evaluation results on the 11-lease library</p><table class="t"><thead><tr>${summary.columns.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const metrics = {
  ABSTRACT_TIME: medSec < 90 ? "a minute" : `${Math.round(medSec / 60)} minutes`,
  COST_PER_LEASE: `$${avgCost.toFixed(2)}`,
  VERIFIED: String(exact), QUOTES: String(quotes), VERIFIED_PCT: pct1(exact, quotes),
  FIELD_ACC: `${fsc.correct} of ${fsc.total} (${pct(fsc.correct, fsc.total)})`,
  EVAL_TABLE: tableHtml,
  _raw: { medSec, avgCost, costs, quotes, verified, exact, partial: fsc.quotes.partial, none: fsc.quotes.none, field: { correct: fsc.correct, total: fsc.total }, llCited, blCited, llSec, blSec,
    ll_ans: count(ans, "leaselens", "correct"), bl_ans: count(ans, "baseline", "correct"), ll_unans: count(unans, "leaselens", "correct"), bl_unans: count(unans, "baseline", "correct"), n_ans: ans.length, n_unans: unans.length },
};
const mPath = path.join(root, "..", "deliverables", "metrics.json");
const prev = fs.existsSync(mPath) ? JSON.parse(fs.readFileSync(mPath, "utf8")) : {};
fs.writeFileSync(mPath, JSON.stringify({ ...prev, ...metrics }, null, 1));
console.log(JSON.stringify(summary, null, 1));
console.log(JSON.stringify(metrics._raw));
