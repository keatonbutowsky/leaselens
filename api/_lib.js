// Shared server library for LeaseLens API routes.
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";

export const MODEL = "claude-opus-5-5";
const BETAS = ["server-side-fallback-2026-07-01"];
const DATA_DIR = path.join(process.cwd(), "data");

let _client = null;
export function client() {
  if (!_client) _client = new Anthropic({ maxRetries: 2, timeout: 280_000 });
  return _client;
}

// Common request options: Opus 5.5 with server-side refusal fallback.
export function baseParams(effort = "low") {
  return { model: MODEL, betas: BETAS, fallbacks: "default", output_config: { effort } };
}

// ---------- data loading (cached per warm instance) ----------
let _lib = null;
export function library() {
  if (_lib) return _lib;
  const readJson = (p, fallback) => {
    try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
  };
  const index = readJson(path.join(DATA_DIR, "leases", "index.json"), []);
  const leases = {};
  for (const m of index) {
    let text = "";
    try { text = fs.readFileSync(path.join(DATA_DIR, "leases", `${m.id}.txt`), "utf8"); } catch {}
    const abstract = readJson(path.join(DATA_DIR, "abstracts", `${m.id}.json`), null);
    leases[m.id] = { meta: m, text, abstract };
  }
  const playbook = readJson(path.join(DATA_DIR, "kb", "playbook.json"), []);
  let playbookMd = "";
  try { playbookMd = fs.readFileSync(path.join(DATA_DIR, "kb", "playbook.md"), "utf8"); } catch {}
  _lib = { index, leases, playbook, playbookMd, chunks: null, bm25: null };
  return _lib;
}

export function playbookPromptText() {
  const { playbook } = library();
  if (!playbook.length) return "(playbook unavailable)";
  return playbook
    .map((r) => `${r.id} | ${r.topic} | ${r.title} | severity: ${r.severity} | flag if: ${r.flag_if} | market norm: ${r.market_norm} | applies to: ${(r.applies_to || []).join(", ")}`)
    .join("\n");
}

// ---------- abstraction schema ----------
export const FIELD_GROUPS = [
  { group: "Parties and premises", call: "A", fields: [
    ["landlord", "Landlord", "Legal name of the landlord"],
    ["tenant", "Tenant", "Legal name of the tenant"],
    ["guarantor", "Guarantor", "Name of any guarantor of the tenant's obligations"],
    ["premises", "Premises and address", "Building, suite or unit, street address, city, state"],
    ["rentable_sf", "Rentable square feet", "Rentable area of the premises and of the building or project if stated"],
    ["permitted_use", "Permitted use", "What the tenant may use the premises for"],
  ]},
  { group: "Term", call: "A", fields: [
    ["lease_date", "Lease date", "Date the lease was signed or made effective"],
    ["commencement", "Commencement date", "When the term and rent start, or how the date is determined"],
    ["expiration", "Expiration date", "When the initial term ends, or how it is determined"],
    ["initial_term", "Initial term", "Length of the initial term"],
    ["renewal_options", "Renewal options", "Number and length of extension options, notice window, and how renewal rent is set"],
    ["termination_option", "Early termination right", "Any right of either party to end the lease early, with conditions and fees"],
  ]},
  { group: "Rent", call: "A", fields: [
    ["base_rent", "Base rent", "Base rent amount and schedule (annual, monthly, per square foot)"],
    ["escalations", "Rent escalations", "How and when base rent increases (fixed percent, fixed steps, CPI)"],
    ["free_rent", "Free rent or abatement", "Any free or abated rent period"],
    ["percentage_rent", "Percentage rent", "Rent based on tenant sales, with breakpoint, if any"],
    ["late_charges", "Late charges and interest", "Late fee and default interest on overdue rent"],
  ]},
  { group: "Expenses", call: "A", fields: [
    ["lease_structure", "Lease structure", "Net, NNN, modified gross, full service gross, or base year, as the lease defines it"],
    ["operating_expenses", "Operating expenses and CAM", "What operating expenses or CAM the tenant pays and its share percentage"],
    ["expense_caps", "Expense caps and exclusions", "Caps on increases in operating expenses or notable exclusions"],
    ["taxes", "Real estate taxes", "Who pays real estate taxes and how"],
    ["insurance", "Insurance requirements", "Tenant's required insurance types and limits; landlord insurance costs passed through"],
    ["utilities", "Utilities", "Who pays utilities and how they are metered or billed"],
  ]},
  { group: "Security and credit", call: "B", fields: [
    ["security_deposit", "Security deposit", "Cash security deposit amount and any reduction or burn-down"],
    ["letter_of_credit", "Letter of credit", "Letter of credit amount, terms, and reductions"],
    ["guaranty_terms", "Guaranty terms", "Scope, cap, and duration of any guaranty"],
  ]},
  { group: "Rights and restrictions", call: "B", fields: [
    ["assignment_sublet", "Assignment and subletting", "Consent standard, permitted transfers without consent, recapture, profit sharing"],
    ["exclusive_use", "Exclusive use and use restrictions", "Exclusive rights granted to tenant, prohibited uses, radius restrictions"],
    ["expansion_rofr", "Expansion, ROFR, ROFO", "Rights to expand, right of first refusal or first offer on space or sale"],
    ["co_tenancy", "Co-tenancy and go-dark", "Co-tenancy requirements, operating covenants, or go-dark rights (mainly retail)"],
    ["relocation", "Landlord relocation right", "Landlord's right to relocate the tenant"],
    ["parking", "Parking", "Parking spaces, ratio, and charges"],
  ]},
  { group: "Risk allocation", call: "B", fields: [
    ["ti_allowance", "Tenant improvement allowance", "Landlord work or allowance for improvements, amount per square foot"],
    ["landlord_repairs", "Landlord repair obligations", "What the landlord must maintain or repair (roof, structure, systems)"],
    ["tenant_repairs", "Tenant repair obligations", "What the tenant must maintain, repair, or replace (including HVAC)"],
    ["alterations", "Alterations and restoration", "Consent for alterations and restoration duty at lease end"],
    ["casualty", "Casualty and condemnation", "Termination rights and rent abatement after fire, casualty, or condemnation"],
    ["default_remedies", "Default and cure periods", "Monetary and non-monetary cure periods, landlord remedies"],
    ["holdover", "Holdover", "Rent and liability if the tenant stays after expiration"],
    ["snda_estoppel", "SNDA and estoppel", "Subordination, non-disturbance, attornment, and estoppel certificate obligations"],
    ["environmental", "Environmental", "Hazardous materials restrictions and indemnities"],
  ]},
];

export const ALL_FIELDS = FIELD_GROUPS.flatMap((g) => g.fields.map(([key, label, hint]) => ({ key, label, hint, group: g.group, call: g.call })));

const nullableNumber = { anyOf: [{ type: "number" }, { type: "null" }] };
const nullableBool = { anyOf: [{ type: "boolean" }, { type: "null" }] };

const fieldSchema = {
  type: "object",
  additionalProperties: false,
  required: ["value", "found", "quote", "section"],
  properties: {
    value: { type: "string", description: "Concise answer, at most 60 words. 'Not stated in lease' when absent." },
    found: { type: "boolean" },
    quote: { type: "string", description: "Verbatim excerpt from the lease, 1 to 3 sentences, copied exactly. Empty string if not found." },
    section: { type: "string", description: "Section or exhibit label where the quote appears, e.g. 'Section 4.2' or 'Exhibit B'. Empty if unknown." },
  },
};

// One array of keyed entries (not one object per field): a per-field object schema compiles to a grammar the API rejects as too large.
function fieldsSchemaFor(call) {
  const keys = ALL_FIELDS.filter((x) => x.call === call).map((f) => f.key);
  const item = { ...fieldSchema, required: ["key", ...fieldSchema.required], properties: { key: { type: "string", enum: keys }, ...fieldSchema.properties } };
  return { type: "object", additionalProperties: false, required: ["fields"], properties: { fields: { type: "array", items: item } } };
}

const metricsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["is_lease", "property_type", "one_line", "summary", "metrics", "flags"],
  properties: {
    is_lease: { type: "boolean", description: "True only if the document is a commercial lease or lease amendment." },
    property_type: { type: "string", enum: ["office", "retail", "industrial", "lab", "medical", "ground", "other"] },
    one_line: { type: "string", description: "One line, e.g. '10-year NNN industrial lease, 120,000 SF, Ontario CA, 3% annual bumps'" },
    summary: { type: "string", description: "3 to 4 sentences an owner would want first: economics, key rights, biggest risks." },
    metrics: {
      type: "object",
      additionalProperties: false,
      required: ["rentable_sf", "term_months", "year1_base_rent_annual", "year1_rent_psf_annual", "annual_escalation_pct", "free_rent_months", "security_deposit_amount", "renewal_option_count", "renewal_option_years_each", "has_early_termination", "has_rofr_rofo", "has_guaranty", "expense_structure", "has_expense_cap", "holdover_pct"],
      properties: {
        rentable_sf: nullableNumber,
        term_months: nullableNumber,
        year1_base_rent_annual: nullableNumber,
        year1_rent_psf_annual: nullableNumber,
        annual_escalation_pct: nullableNumber,
        free_rent_months: nullableNumber,
        security_deposit_amount: nullableNumber,
        renewal_option_count: nullableNumber,
        renewal_option_years_each: nullableNumber,
        has_early_termination: nullableBool,
        has_rofr_rofo: nullableBool,
        has_guaranty: nullableBool,
        expense_structure: { type: "string", enum: ["absolute_net", "nnn", "modified_gross", "full_service_gross", "base_year", "ground", "other", "unknown"] },
        has_expense_cap: nullableBool,
        holdover_pct: nullableNumber,
      },
    },
    flags: {
      type: "array",
      description: "Owner-side red flags. Only raise a flag when a playbook rule's 'flag if' condition is met.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["rule_id", "title", "severity", "finding", "quote", "section"],
        properties: {
          rule_id: { type: "string" },
          title: { type: "string" },
          severity: { type: "string", enum: ["high", "medium", "low"] },
          finding: { type: "string", description: "What the lease says and why it matters to the owner, at most 50 words." },
          quote: { type: "string", description: "Verbatim excerpt supporting the flag, or empty if the flag is about a missing protection." },
          section: { type: "string" },
        },
      },
    },
  },
};

const ABSTRACT_SYSTEM = `You are LeaseLens, a senior commercial lease abstractor working for a small landlord's asset management team (family offices and owners with 5 to 200 leases).

Rules:
- Use only the lease text provided. Never use outside knowledge about the parties or property.
- Every quote must be copied verbatim from the lease (exact words, punctuation, and capitalization), 1 to 3 sentences, at most 400 characters. Do not stitch together text from different places. Do not paraphrase inside a quote.
- If a term is not in the lease, set found=false, value="Not stated in lease", quote="", section="".
- Values are concise and specific: amounts with $ and units, dates as written in the lease (add ISO in parentheses when unambiguous), percentages as numbers with %.
- If a value must be computed (for example annual rent from monthly rent), compute it carefully and say "(computed)".
- Section labels should match the lease's own numbering, for example "Section 7.2", "Article 12", "Exhibit C", "Basic Lease Information".
- Write for an owner: plain English, no legal advice.`;

const PLAYBOOK_PREAMBLE = `Owner-side review playbook (rule id | topic | title | severity | flag if | market norm | applies to). Flag only when a rule's "flag if" condition is clearly met by the lease, cite that rule id, and keep the playbook severity unless the lease makes the issue clearly worse or milder.`;

function callInstruction(call) {
  if (call === "C") {
    return `Task: classify the document, write the one-line description and owner summary, fill the numeric metrics (null when not stated or not derivable; annual_escalation_pct is the typical yearly increase in percent; year1 figures are for the first full year of base rent before abatement), and list owner-side red flags under the playbook rules. Return 3 to 10 flags, most severe first. If the document is not a lease, set is_lease=false, keep text fields short, and return no flags.`;
  }
  const keys = ALL_FIELDS.filter((f) => f.call === call).map((f) => `- ${f.key}: ${f.label}. ${f.hint}`).join("\n");
  return `Task: extract these abstract fields from the lease. Return exactly one entry in "fields" for every key below, in this order, each key once.\n${keys}`;
}

function leaseDocBlock(text, title) {
  return { type: "document", source: { type: "text", media_type: "text/plain", data: text }, title: title || "Lease", cache_control: { type: "ephemeral" } };
}

async function runStructured(call, text, title, effort, onStarted = null) {
  const schema = call === "C" ? metricsSchema : fieldsSchemaFor(call);
  const system = [
    { type: "text", text: ABSTRACT_SYSTEM },
    { type: "text", text: `${PLAYBOOK_PREAMBLE}\n${playbookPromptText()}`, cache_control: { type: "ephemeral" } },
  ];
  const p = baseParams(effort);
  const stream = client().beta.messages.stream({
    ...p,
    max_tokens: 16000,
    output_config: { ...p.output_config, format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content: [leaseDocBlock(text, title), { type: "text", text: callInstruction(call) }] }],
  });
  // First content block means the prompt has been read and its cache entry written.
  if (onStarted) {
    let fired = false;
    stream.on("streamEvent", (ev) => { if (!fired && ev.type === "content_block_start") { fired = true; onStarted(); } });
  }
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("The model declined to process this document.");
  if (msg.stop_reason === "max_tokens") throw new Error("The abstract was cut off (output limit).");
  const raw = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let data = JSON.parse(raw);
  if (call !== "C") data = Object.fromEntries((data.fields || []).map(({ key, ...rest }) => [key, rest]));
  return { data, usage: msg.usage };
}

// ---------- quote verification ----------
function normalizeWithMap(s) {
  let out = "";
  const map = [];
  let prevSpace = false;
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (c === "‘" || c === "’" || c === "‛") c = "'";
    else if (c === "“" || c === "”") c = '"';
    else if (c === "–" || c === "—") c = "-";
    else if (c === "­") continue;
    if (/\s/.test(c)) {
      if (prevSpace) continue;
      c = " ";
      prevSpace = true;
    } else prevSpace = false;
    out += c.toLowerCase();
    map.push(i);
  }
  return { out, map };
}

const normCache = new Map();
function normText(text) {
  const key = text.length + ":" + text.slice(0, 200);
  if (!normCache.has(key)) {
    if (normCache.size > 20) normCache.clear();
    normCache.set(key, normalizeWithMap(text));
  }
  return normCache.get(key);
}

export function locateQuote(text, quote) {
  if (!quote || quote.length < 8) return null;
  const T = normText(text);
  const q = normalizeWithMap(quote).out.trim().replace(/^\.{3}|\.{3}$/g, "").trim();
  const tryFind = (needle) => {
    if (needle.length < 20) return -1;
    return T.out.indexOf(needle);
  };
  let idx = T.out.indexOf(q);
  if (idx >= 0) return { start: T.map[idx], end: T.map[Math.min(idx + q.length - 1, T.map.length - 1)] + 1, match: "exact" };
  // partial: longest fragment split on ellipses or sentence breaks
  const frags = q.split(/\s*(?:\.\.\.|…|;)\s*/).filter((f) => f.length >= 30).sort((a, b) => b.length - a.length);
  for (const f of frags) {
    idx = tryFind(f);
    if (idx >= 0) return { start: T.map[idx], end: T.map[idx + f.length - 1] + 1, match: "partial" };
  }
  for (const n of [120, 80, 50]) {
    if (q.length > n) {
      idx = tryFind(q.slice(0, n));
      if (idx >= 0) return { start: T.map[idx], end: T.map[Math.min(idx + n - 1, T.map.length - 1)] + 1, match: "partial" };
      idx = tryFind(q.slice(-n));
      if (idx >= 0) return { start: T.map[idx], end: T.map[idx + n - 1] + 1, match: "partial" };
    }
  }
  return null;
}

// ---------- full abstraction pipeline ----------
export async function abstractLease(text, title, effort = "low", onProgress = null, { stagger = true } = {}) {
  const t0 = Date.now();
  const run = (call, onStarted) => runStructured(call, text, title, effort, onStarted).then((r) => { if (onProgress) onProgress(call); return r; });
  let a, b, c;
  if (stagger) {
    // Start call A alone; start B and C once A has begun answering, so they can read the lease from A's prompt cache.
    let release;
    const gate = new Promise((r) => { release = r; });
    const pa = run("A", () => release());
    pa.catch(() => release());
    await gate;
    [a, b, c] = await Promise.all([pa, run("B"), run("C")]);
  } else {
    [a, b, c] = await Promise.all([run("A"), run("B"), run("C")]);
  }
  const fields = ALL_FIELDS.map((f) => {
    const src = (f.call === "A" ? a.data : b.data)[f.key] || { value: "Not stated in lease", found: false, quote: "", section: "" };
    const loc = src.found ? locateQuote(text, src.quote) : null;
    return { key: f.key, label: f.label, group: f.group, ...src, loc };
  });
  const flags = (c.data.flags || []).map((fl) => ({ ...fl, loc: fl.quote ? locateQuote(text, fl.quote) : null }));
  const quotes = [...fields.filter((f) => f.found && f.quote), ...flags.filter((f) => f.quote)];
  const verified = quotes.filter((q) => q.loc).length;
  const usage = [a.usage, b.usage, c.usage].reduce((acc, u) => {
    for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) acc[k] = (acc[k] || 0) + (u?.[k] || 0);
    return acc;
  }, {});
  return {
    is_lease: c.data.is_lease,
    property_type: c.data.property_type,
    one_line: c.data.one_line,
    summary: c.data.summary,
    metrics: c.data.metrics,
    fields,
    flags,
    stats: {
      quotes: quotes.length,
      verified,
      verified_pct: quotes.length ? Math.round((verified / quotes.length) * 1000) / 10 : null,
      fields_found: fields.filter((f) => f.found).length,
      fields_total: fields.length,
      seconds: Math.round((Date.now() - t0) / 100) / 10,
      model: MODEL,
      effort,
      usage,
    },
    generated_at: new Date().toISOString(),
  };
}

// ---------- lexical retrieval (BM25) over library clauses ----------
const STOP = new Set("the a an and or of to in for on by with at from as is are be been this that such any all its it their his her shall will may which upon under than other into each per not no if then thereof hereof herein hereunder tenant landlord lease premises section".split(" "));
const SYN = {
  terminate: ["termination", "cancel", "cancellation"], termination: ["terminate", "cancel"],
  sublet: ["sublease", "subletting", "assignment", "assign", "transfer"], sublease: ["sublet", "assignment", "transfer"],
  assign: ["assignment", "transfer", "sublet"], renew: ["renewal", "extension", "extend", "option"], renewal: ["extension", "extend", "option", "renew"],
  extension: ["renewal", "extend", "option"], rent: ["base", "monthly", "annual", "payment"], escalation: ["increase", "adjustment", "bump"],
  increase: ["escalation", "adjustment"], deposit: ["security", "letter", "credit"], cam: ["operating", "expenses", "common", "area"],
  expenses: ["operating", "costs"], insurance: ["insure", "liability", "property"], repair: ["maintain", "maintenance", "replace", "repairs"],
  hvac: ["heating", "ventilation", "air", "conditioning"], roof: ["structural", "structure"], holdover: ["holding", "over", "surrender"],
  parking: ["spaces", "stalls", "vehicles"], exclusive: ["exclusive", "restriction", "prohibited"], guaranty: ["guarantor", "guarantee"],
  default: ["event", "cure", "remedies"], casualty: ["fire", "damage", "destruction", "condemnation"], snda: ["subordination", "nondisturbance", "attornment", "estoppel"],
  allowance: ["improvement", "improvements", "tenant", "work"], free: ["abatement", "abate", "abated"], abatement: ["free", "abate"],
  relocate: ["relocation", "substitute"], radius: ["restriction", "distance", "miles"], hazardous: ["environmental", "materials", "substances"],
  environmental: ["hazardous", "materials", "contamination"], taxes: ["tax", "assessments"], utilities: ["electricity", "water", "gas", "utility"],
};
function tokenize(s) {
  return (s.toLowerCase().match(/[a-z][a-z0-9]{1,}/g) || []).filter((w) => !STOP.has(w));
}

function buildChunks() {
  const lib = library();
  const chunks = [];
  for (const id of Object.keys(lib.leases)) {
    const text = lib.leases[id].text;
    if (!text) continue;
    const bounds = [0];
    const re = /\n\s*\n/g;
    let m;
    while ((m = re.exec(text))) bounds.push(m.index + m[0].length);
    bounds.push(text.length);
    let cs = 0;
    for (let i = 1; i < bounds.length; i++) {
      const be = bounds[i];
      if (be - cs >= 1200 || i === bounds.length - 1) {
        for (let s = cs; s < be; s += 1800) {
          const e = Math.min(be, s + 2000);
          const slice = text.slice(s, e);
          if (slice.trim().length > 40) chunks.push({ id, start: s, end: e, text: slice });
          if (e === be) break;
        }
        cs = be;
      }
    }
  }
  const df = new Map();
  let totalLen = 0;
  for (const c of chunks) {
    const toks = tokenize(c.text);
    c.len = toks.length; totalLen += toks.length;
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    c.tf = tf;
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  lib.chunks = chunks;
  lib.bm25 = { df, avgLen: totalLen / Math.max(chunks.length, 1), N: chunks.length };
}

export function retrieve(query, k = 10, perLease = 3) {
  const lib = library();
  if (!lib.chunks) buildChunks();
  const { df, avgLen, N } = lib.bm25;
  const base = tokenize(query);
  const terms = new Map();
  for (const t of base) {
    terms.set(t, 1);
    for (const s of SYN[t] || []) if (!terms.has(s)) terms.set(s, 0.4);
  }
  const k1 = 1.4, b = 0.75;
  const scored = [];
  for (const c of lib.chunks) {
    let s = 0;
    for (const [t, w] of terms) {
      const f = c.tf.get(t);
      if (!f) continue;
      const n = df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += w * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * c.len) / avgLen)));
    }
    if (s > 0) scored.push([s, c]);
  }
  scored.sort((x, y) => y[0] - x[0]);
  const out = [], count = {};
  for (const [s, c] of scored) {
    if ((count[c.id] || 0) >= perLease) continue;
    count[c.id] = (count[c.id] || 0) + 1;
    out.push({ ...c, score: s });
    if (out.length >= k) break;
  }
  return out;
}

// ---------- HTTP helpers ----------
export async function readBody(req) {
  if (req.body !== undefined && req.body !== null && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const s = Buffer.concat(chunks).toString("utf8");
  try { return JSON.parse(s || "{}"); } catch { return {}; }
}

export function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(obj));
}

const buckets = new Map();
export function rateLimit(req, name, max, windowMs) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "local").split(",")[0].trim();
  const key = `${name}:${ip}`;
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return false; }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) buckets.clear();
  return true;
}

export function apiErrorMessage(err) {
  if (err instanceof Anthropic.AuthenticationError) return "The AI service key is not configured correctly.";
  if (err instanceof Anthropic.RateLimitError) return "The AI service is busy right now. Please try again in a moment.";
  if (err instanceof Anthropic.BadRequestError) return "The AI service rejected the request: " + (err.message || "bad request");
  if (err instanceof Anthropic.APIError) return `The AI service returned an error (${err.status}).`;
  return err?.message || "Unexpected error";
}

// Map citations from a final message into a compact, client-friendly shape.
export function mapCitationBlocks(content, docMap) {
  const out = [];
  for (const b of content) {
    if (b.type !== "text") continue;
    const cites = (b.citations || []).map((c) => {
      const d = docMap[c.document_index] || {};
      const base = d.offset || 0;
      return {
        doc: d.kind || "lease",
        leaseId: d.leaseId || null,
        title: d.title || c.document_title || "",
        start: c.start_char_index != null ? base + c.start_char_index : null,
        end: c.end_char_index != null ? base + c.end_char_index : null,
        cited_text: c.cited_text,
      };
    });
    out.push({ text: b.text, citations: cites });
  }
  return out;
}
export { fieldsSchemaFor, metricsSchema };
