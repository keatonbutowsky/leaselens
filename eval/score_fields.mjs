// Score LeaseLens abstracts (data/abstracts) against the independent answer key (eval/answer-key).
// node eval/score_fields.mjs  -> writes eval/field-scores.json and prints a table
import fs from "node:fs";
import path from "node:path";
import { locateQuote } from "../api/_lib.js";

const root = process.cwd();
const keyDir = path.join(root, "eval", "answer-key");
const absDir = path.join(root, "data", "abstracts");
const leaseDir = path.join(root, "data", "leases");

// Values the answer key itself flags as defensible alternatives (see notes in each key file).
const ALT = {
  "office-eastside-distilling-portland-2019": { year1_base_rent_annual: [57187.5] },
  "industrial-rayzebio-indianapolis-2021": { year1_base_rent_annual: [278250] },
  "retail-body-and-mind-las-vegas-2017": { year1_base_rent_annual: [142500] },
  "office-inogen-cleveland-2018": { year1_base_rent_annual: [107550] },
  "retail-prime-meridian-tallahassee-2018": { year1_base_rent_annual: [294540], rentable_sf: [14700], has_early_termination: [true] },
  "industrial-priority-fulfillment-irving-2020": { year1_base_rent_annual: [248733.36] },
  "industrial-american-bear-itasca-2021": { year1_base_rent_annual: [563096.6] },
  "retail-lmp-rentals-miami-beach-2018": { term_months: [13] },
  "office-republic-bank-louisville-2020": { has_early_termination: [false] },
  "ground-pwk-hangars-wheeling-2023": { has_early_termination: [false] },
};
const NULL_IS_ZERO = new Set(["security_deposit_amount", "renewal_option_count", "renewal_option_years_each"]);
const TOL = { year1_base_rent_annual: 0.02, rentable_sf: 0.01 };
const FIELDS = ["landlord", "tenant", "rentable_sf", "term_months", "year1_base_rent_annual", "security_deposit_amount", "renewal_option_count", "renewal_option_years_each", "has_early_termination", "holdover_pct"];

const SUFFIX = /\b(llc|l\.l\.c|inc|incorporated|corp|corporation|company|co|ltd|limited|lp|l\.p|llp|plc|a|an|the|and|of|liability|partnership|delaware|nevada|texas|florida|ohio|illinois|kentucky|oregon|california|indiana|spe)\b/g;
const toks = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]/g, " ").replace(SUFFIX, " ").split(/\s+/).filter((t) => t.length > 1);
function nameMatch(got, want) {
  const g = new Set(toks(got)), w = toks(want);
  if (!w.length) return !toks(got).length;
  const hit = w.filter((t) => g.has(t)).length;
  return hit / w.length >= 0.75;
}
function numMatch(field, got, want, alts = []) {
  const norm = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
  let g = norm(got), w = norm(want);
  if (NULL_IS_ZERO.has(field)) { if (g === null) g = 0; if (w === null) w = 0; }
  const targets = [w, ...alts.map(norm)];
  return targets.some((t) => {
    if (t === null || g === null) return t === g;
    if (t === 0 || g === 0) return t === g;
    return Math.abs(g - t) / Math.abs(t) <= (TOL[field] ?? 0.001);
  });
}

const rows = [];
let correct = 0, total = 0;
const byField = Object.fromEntries(FIELDS.map((f) => [f, { correct: 0, total: 0 }]));
let exact = 0, partial = 0, none = 0;
for (const f of fs.readdirSync(keyDir).filter((x) => x.endsWith(".json"))) {
  const key = JSON.parse(fs.readFileSync(path.join(keyDir, f), "utf8"));
  const absPath = path.join(absDir, f);
  if (!fs.existsSync(absPath)) { console.log(`SKIP ${key.id}: no abstract yet`); continue; }
  const a = JSON.parse(fs.readFileSync(absPath, "utf8"));
  const text = fs.readFileSync(path.join(leaseDir, `${key.id}.txt`), "utf8");
  const fieldVal = (k) => (a.fields.find((x) => x.key === k) || {}).value;
  for (const fld of FIELDS) {
    const want = key.fields[fld]?.value ?? null;
    const alts = ALT[key.id]?.[fld] || [];
    let got, ok;
    if (fld === "landlord" || fld === "tenant") { got = fieldVal(fld); ok = nameMatch(got, want); }
    else if (fld === "has_early_termination") { got = a.metrics?.[fld]; ok = got === want || alts.includes(got); }
    else { got = a.metrics?.[fld]; ok = numMatch(fld, got, want, alts); }
    rows.push({ id: key.id, field: fld, want, got, ok });
    byField[fld].total++; total++;
    if (ok) { byField[fld].correct++; correct++; }
  }
  // quote verification split by match level (recomputed here so the split is explicit)
  for (const q of [...a.fields.filter((x) => x.found && x.quote), ...a.flags.filter((x) => x.quote)]) {
    const loc = locateQuote(text, q.quote);
    if (!loc) none++; else if (loc.match === "exact") exact++; else partial++;
  }
}
const out = { correct, total, accuracy: total ? correct / total : null, byField, quotes: { exact, partial, none, total: exact + partial + none }, misses: rows.filter((r) => !r.ok), rows };
fs.writeFileSync(path.join(root, "eval", "field-scores.json"), JSON.stringify(out, null, 1));
console.log(`Field accuracy: ${correct}/${total} (${total ? ((correct / total) * 100).toFixed(1) : "n/a"}%)`);
for (const [k, v] of Object.entries(byField)) console.log(`  ${k.padEnd(26)} ${v.correct}/${v.total}`);
console.log(`Quotes: exact ${exact}, partial ${partial}, not found ${none}`);
console.log("Misses:");
for (const r of out.misses) console.log(`  ${r.id}  ${r.field}  want=${JSON.stringify(r.want)}  got=${JSON.stringify(r.got)}`);
