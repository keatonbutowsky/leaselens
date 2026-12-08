// LeaseLens front end (vanilla JS, no build step).
const $ = (sel, root = document) => root.querySelector(sel);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = {
  index: null,
  abstracts: {},
  texts: {},
  playbook: null,
  refs: null,
  upload: null,
  chats: {},
  portfolioChat: [],
  portfolioSources: [],
  evalSummary: undefined,
};

// ---------- formatting ----------
const fmtInt = (n) => (n == null || isNaN(n) ? "n/a" : Math.round(n).toLocaleString());
const fmtMoney = (n) => (n == null || isNaN(n) ? "n/a" : "$" + Math.round(n).toLocaleString());
const fmtPsf = (n) => (n == null || isNaN(n) ? "n/a" : "$" + Number(n).toFixed(2));
const fmtPct = (n) => (n == null || isNaN(n) ? "n/a" : Number(n).toFixed(Number(n) % 1 === 0 ? 0 : 1) + "%");
const fmtTerm = (m) => (m == null || isNaN(m) ? "n/a" : m % 12 === 0 ? `${m / 12} yrs` : m >= 24 ? `${(m / 12).toFixed(1)} yrs` : `${m} mo`);
const fmtBool = (b) => (b == null ? "n/a" : b ? "Yes" : "No");
const STRUCT = { absolute_net: "Absolute net", nnn: "NNN", modified_gross: "Modified gross", full_service_gross: "Full service gross", base_year: "Base year", ground: "Ground lease", other: "Other", unknown: "n/a" };
const median = (arr) => {
  const a = arr.filter((x) => x != null && !isNaN(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), ms);
}

function openModal(...nodes) {
  const body = $("#modal-body");
  body.innerHTML = "";
  body.append(...nodes);
  $("#modal").classList.remove("hidden");
}
function closeModal() { $("#modal").classList.add("hidden"); }
$("#modal-close").addEventListener("click", closeModal);
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

// ---------- data ----------
async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function loadIndex() {
  if (!state.index) state.index = await getJSON("/data/leases/index.json");
  return state.index;
}
async function loadAbstract(id) {
  if (id === "upload") return state.upload?.abstract || null;
  if (!(id in state.abstracts)) {
    try { state.abstracts[id] = await getJSON(`/data/abstracts/${id}.json`); } catch { state.abstracts[id] = null; }
  }
  return state.abstracts[id];
}
async function loadText(id) {
  if (id === "upload") return state.upload?.text || "";
  if (!state.texts[id]) {
    const r = await fetch(`/data/leases/${id}.txt`);
    state.texts[id] = r.ok ? await r.text() : "";
  }
  return state.texts[id];
}
async function loadPlaybook() {
  if (!state.playbook) {
    try {
      const [pb, refs] = await Promise.all([getJSON("/data/kb/playbook.json"), getJSON("/data/kb/references.json")]);
      state.playbook = pb; state.refs = refs;
    } catch { state.playbook = []; state.refs = []; }
  }
  return state.playbook;
}
async function loadEval() {
  if (state.evalSummary === undefined) {
    try { state.evalSummary = await getJSON("/data/eval/summary.json"); } catch { state.evalSummary = null; }
  }
  return state.evalSummary;
}
function restoreUpload() {
  try {
    const s = sessionStorage.getItem("leaselens-upload");
    if (s) state.upload = JSON.parse(s);
  } catch {}
}
restoreUpload();

async function streamNDJSON(url, body, onEvent) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    let msg = `Request failed (${r.status}).`;
    try { const j = await r.json(); msg = j.error || msg; } catch {}
    throw new Error(msg);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
  if (buf.trim()) onEvent(JSON.parse(buf));
}

function sendFeedback(payload) {
  fetch("/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => {});
}

// ---------- text location helpers ----------
function pageAt(text, offset) {
  const before = text.slice(Math.max(0, offset - 60000), offset);
  const m = [...before.matchAll(/\[Page (\d+)\]/g)];
  return m.length ? `p. ${m[m.length - 1][1]}` : "";
}
function sectionAt(text, offset) {
  const before = text.slice(Math.max(0, offset - 6000), offset + 1);
  const re = /(?:^|\n)\s*((?:ARTICLE|Article|SECTION|Section)\s+[0-9IVXLC]+[.:]?[^\n]{0,50}|\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+[A-Z][A-Za-z ,&'/-]{2,45}|[a-z]\)\s*[A-Z][A-Za-z ,&'/-]{2,40})/g;
  let last = null, m;
  while ((m = re.exec(before))) last = m[1];
  return last ? last.trim().replace(/\s+/g, " ").slice(0, 48) : "";
}

// ---------- router ----------
function parseHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [p, qs] = raw.split("?");
  return { parts: p.split("/").filter(Boolean), q: Object.fromEntries(new URLSearchParams(qs || "")) };
}
function setActiveNav(route) {
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
}
async function route() {
  const { parts, q } = parseHash();
  const app = $("#app");
  app.innerHTML = "";
  window.scrollTo(0, 0);
  closeModal();
  try {
    if (!parts.length) { setActiveNav("library"); return await renderLibrary(app); }
    if (parts[0] === "lease") { setActiveNav(parts[1] === "upload" ? "upload" : "library"); return await renderLease(app, decodeURIComponent(parts[1] || ""), q); }
    if (parts[0] === "upload") { setActiveNav("upload"); return renderUpload(app); }
    if (parts[0] === "portfolio") { setActiveNav("portfolio"); return await renderPortfolio(app); }
    if (parts[0] === "about") { setActiveNav("about"); return await renderAbout(app); }
    setActiveNav("library");
    await renderLibrary(app);
  } catch (err) {
    console.error(err);
    app.append(h("div", { class: "notice err" }, "Something went wrong loading this page: " + err.message));
  }
}
window.addEventListener("hashchange", route);

// ---------- library ----------
function typeBadge(t) { return h("span", { class: `type-badge ${t || ""}` }, t === "upload" ? "your upload" : t || "lease"); }
function flagCounts(abs) {
  const f = abs?.flags || [];
  return { high: f.filter((x) => x.severity === "high").length, medium: f.filter((x) => x.severity === "medium").length, total: f.length };
}

async function renderLibrary(app) {
  const idx = await loadIndex();
  const abs = await Promise.all(idx.map((m) => loadAbstract(m.id)));
  // Count only exact (word for word) matches, not partial ones, for the "verified word for word" stat.
  const exactCount = (a) => [...a.fields.filter((x) => x.found && x.quote), ...(a.flags || []).filter((x) => x.quote)].filter((x) => x.loc?.match === "exact").length;
  const totals = abs.reduce((acc, a) => { if (a) { acc.q += a.stats.quotes; acc.v += exactCount(a); acc.f += a.stats.fields_found; } return acc; }, { q: 0, v: 0, f: 0 });
  const vPct = totals.q ? ((totals.v / totals.q) * 100).toFixed(1) : null;
  const totalChars = idx.reduce((s, m) => s + (m.chars || 0), 0);

  app.append(
    h("section", { class: "hero" },
      h("div", {},
        h("h1", {}, "Read a 100-page lease in a minute, and trust what you read."),
        h("p", {}, "LeaseLens gives small and mid-size landlords a cited abstract of every key term, owner-side red flags checked against a sourced playbook, and answers to any question. Every claim links to the exact clause in the lease."),
        h("div", { class: "cta-row" },
          h("a", { class: "btn primary", href: `#/lease/${idx[0]?.id || ""}` }, "Open a sample lease"),
          h("a", { class: "btn ghost-light", href: "#/upload" }, "Abstract your own lease"),
          h("a", { class: "btn ghost-light", href: "#/portfolio" }, "Ask the whole portfolio"),
        ),
      ),
      h("div", { class: "stats" },
        h("div", { class: "stat" }, h("b", {}, String(idx.length)), h("span", {}, "real commercial leases filed with the SEC")),
        h("div", { class: "stat" }, h("b", {}, vPct ? `${vPct}%` : "n/a"), h("span", {}, "of quoted clauses verified word for word")),
        h("div", { class: "stat" }, h("b", {}, `${Math.round(totalChars / 1000).toLocaleString()}k`), h("span", {}, "characters of lease text searchable")),
      ),
    ),
  );

  const types = ["all", ...new Set(idx.map((m) => m.property_type))];
  let filter = "all";
  const grid = h("div", { class: "grid" });
  const chips = h("div", { class: "filters" });
  const draw = () => {
    grid.innerHTML = "";
    chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.dataset.t === filter));
    idx.forEach((m, i) => {
      if (filter !== "all" && m.property_type !== filter) return;
      const a = abs[i];
      const met = a?.metrics || {};
      const fc = flagCounts(a);
      grid.append(
        h("div", { class: "card lease-card", onclick: () => (location.hash = `#/lease/${m.id}`), tabindex: 0, onkeydown: (e) => { if (e.key === "Enter") location.hash = `#/lease/${m.id}`; } },
          h("div", {}, typeBadge(m.property_type)),
          h("h3", {}, m.tenant || m.title),
          h("div", { class: "sub" }, `${m.city || ""}${m.state ? ", " + m.state : ""}  |  Landlord: ${m.landlord || "n/a"}`),
          h("div", { class: "kv" },
            h("div", {}, h("b", {}, fmtInt(met.rentable_sf ?? m.rentable_sf)), h("span", {}, "Square feet")),
            h("div", {}, h("b", {}, fmtTerm(met.term_months)), h("span", {}, "Initial term")),
            h("div", {}, h("b", {}, fmtPct(met.annual_escalation_pct)), h("span", {}, "Escalation")),
          ),
          a ? h("div", { class: "sub" }, a.one_line) : h("div", { class: "sub" }, "Abstract pending"),
          h("div", { class: "flag-count" }, h("span", { class: "h" }, `${fc.high} high`), "  ", h("span", { class: "m" }, `${fc.medium} medium`), h("span", { class: "muted" }, ` owner flags  |  filed ${m.filing_date || ""}`)),
        ),
      );
    });
  };
  for (const t of types) chips.append(h("button", { class: "chip", dataset: { t }, onclick: () => { filter = t; draw(); } }, t === "all" ? "All leases" : t[0].toUpperCase() + t.slice(1)));
  app.append(h("h2", { class: "section-title" }, "Sample lease library"), chips, grid);
  if (state.upload) {
    app.append(h("h2", { class: "section-title" }, "Your upload (this browser session)"),
      h("div", { class: "grid" }, h("div", { class: "card lease-card", onclick: () => (location.hash = "#/lease/upload") }, h("div", {}, typeBadge("upload")), h("h3", {}, state.upload.meta.title), h("div", { class: "sub" }, state.upload.abstract.one_line))));
  }
  draw();
}

// ---------- document viewer ----------
function makeViewer(text, title) {
  const body = h("div", { class: "viewer", tabindex: 0 });
  body.textContent = text || "(no text)";
  const banner = h("div", { class: "cite-banner hidden" });
  const search = h("input", { type: "search", placeholder: "Search the lease", "aria-label": "Search the lease" });
  let searchPos = 0, lastTerm = "";
  const api = {
    el: null,
    show(start, end, label) {
      if (start == null || end == null || isNaN(start) || isNaN(end) || start < 0 || end > text.length || end <= start) {
        toast("That passage could not be located in the lease text.");
        return;
      }
      body.textContent = "";
      const mark = h("mark", {}, text.slice(start, end));
      body.append(document.createTextNode(text.slice(0, start)), mark, document.createTextNode(text.slice(end)));
      const where = [sectionAt(text, start), pageAt(text, start)].filter(Boolean).join("  |  ");
      banner.innerHTML = "";
      banner.append(h("span", {}, h("b", {}, label || "Cited passage"), where ? `  (${where})` : ""), h("button", { class: "btn small", onclick: () => revealIn(mark, true) }, "Re-center"));
      banner.classList.remove("hidden");
      requestAnimationFrame(() => revealIn(mark, true));
    },
    find(term) {
      if (!term) return;
      if (term !== lastTerm) { searchPos = 0; lastTerm = term; }
      const lower = text.toLowerCase();
      let i = lower.indexOf(term.toLowerCase(), searchPos);
      if (i < 0 && searchPos > 0) { searchPos = 0; i = lower.indexOf(term.toLowerCase(), 0); }
      if (i < 0) { toast(`"${term}" not found`); return; }
      api.show(i, i + term.length, `Search: "${term}"`);
      searchPos = i + term.length;
    },
  };
  search.addEventListener("keydown", (e) => { if (e.key === "Enter") api.find(search.value.trim()); });
  api.el = h("div", { class: "panel viewer-panel" },
    h("div", { class: "viewer-head" }, h("div", { class: "title" }, title || "Lease text"), search, h("button", { class: "btn small", onclick: () => api.find(search.value.trim()) }, "Find next")),
    banner,
    body,
  );
  return api;
}

function citeChip(item, viewer, text) {
  const loc = item.loc;
  const cls = loc ? (loc.match === "exact" ? "cite" : "cite partial") : "cite none";
  const icon = loc ? (loc.match === "exact" ? "✓" : "≈") : "!";
  const label = item.section || (loc ? sectionAt(text, loc.start) : "") || "Source";
  const tip = loc ? (loc.match === "exact" ? "Quote verified word for word against the lease. Click to see it in context." : "Quote partially matched in the lease. Click to see the closest passage.") : "This quote could not be found in the lease text. Treat this value with caution.";
  return h("button", { class: cls, title: tip, onclick: () => {
    if (loc) viewer.show(loc.start, loc.end, `${item.label || item.title}${item.section ? ": " + item.section : ""}`);
    else openModal(h("h3", {}, "Unverified quote"), h("p", { class: "muted" }, "LeaseLens could not find this exact language in the lease text, so it is shown here for review rather than linked."), h("div", { class: "quote" }, item.quote || "(no quote)"));
  } }, `${label} ${icon}`);
}

// ---------- lease workspace ----------
async function renderLease(app, id, q) {
  let meta, abstract, text;
  if (id === "upload") {
    if (!state.upload) {
      app.append(h("div", { class: "notice info" }, "There is no uploaded lease in this browser session. ", h("a", { href: "#/upload" }, "Abstract a lease"), " or open one from the ", h("a", { href: "#/" }, "library"), "."));
      return;
    }
    ({ meta, abstract, text } = state.upload);
  } else {
    const idx = await loadIndex();
    meta = idx.find((m) => m.id === id);
    if (!meta) { app.append(h("div", { class: "notice err" }, "Lease not found. ", h("a", { href: "#/" }, "Back to the library"))); return; }
    app.append(h("div", { class: "skeleton" }), h("div", { class: "skeleton" }));
    [abstract, text] = await Promise.all([loadAbstract(id), loadText(id)]);
    app.innerHTML = "";
  }
  const isUpload = id === "upload";
  const viewer = makeViewer(text, isUpload ? meta.title : "Full lease text (SEC exhibit)");

  const head = h("div", { class: "ws-head" },
    h("div", {},
      h("div", {}, typeBadge(isUpload ? "upload" : meta.property_type), " ", h("a", { href: "#/", class: "muted", style: "font-size:13px" }, "Back to library")),
      h("h1", {}, meta.title),
      h("div", { class: "sub" }, isUpload ? `Uploaded this session  |  ${text.length.toLocaleString()} characters` : `${meta.filing_company || ""} ${meta.form || ""} ${meta.exhibit || ""}, filed ${meta.filing_date || ""}  |  `, isUpload ? "" : h("a", { href: meta.source_url, target: "_blank", rel: "noopener" }, "Original SEC filing")),
    ),
    h("div", { class: "ws-actions" },
      h("button", { class: "btn", onclick: () => exportExcel(meta, abstract) , disabled: !abstract }, "Export to Excel"),
      h("button", { class: "btn", onclick: () => copyMemo(meta, abstract), disabled: !abstract }, "Copy summary memo"),
      h("button", { class: "btn", onclick: () => window.print() }, "Print"),
    ),
  );

  const tabNames = [["abstract", "Abstract"], ["flags", "Red flags"], ["ask", "Ask the lease"]];
  const tabs = h("div", { class: "tabs", role: "tablist" });
  const body = h("div", { class: "panel-body" });
  const chatKey = isUpload ? "upload" : id;
  let current = q.tab || "abstract";
  const show = (name, opts = {}) => {
    current = name;
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    body.innerHTML = "";
    if (name === "abstract") renderAbstractTab(body, abstract, meta, viewer, text);
    if (name === "flags") renderFlagsTab(body, abstract, viewer, text, (qq) => show("ask", { prefill: qq }));
    if (name === "ask") renderAskTab(body, { leaseId: isUpload ? null : id, text, title: meta.title, viewer, chatKey, propertyType: abstract?.property_type || meta.property_type, prefill: opts.prefill });
  };
  for (const [key, label] of tabNames) {
    const b = h("button", { role: "tab", dataset: { tab: key }, onclick: () => show(key) }, label);
    if (key === "flags" && abstract?.flags?.length) b.append(h("span", { class: "count" }, String(abstract.flags.filter((f) => f.severity === "high").length || abstract.flags.length)));
    tabs.append(b);
  }
  app.append(head, h("div", { class: "workspace" }, h("div", { class: "panel" }, tabs, body), viewer.el));
  show(current);
  if (q.s && q.e) viewer.show(Number(q.s), Number(q.e), q.label || "Cited passage");
}

async function libraryStats() {
  const idx = await loadIndex();
  const abs = (await Promise.all(idx.map((m) => loadAbstract(m.id)))).filter(Boolean);
  const pick = (k, type) => abs.filter((a) => !type || a.property_type === type).map((a) => a.metrics?.[k]);
  return { pick, n: abs.length };
}

async function renderAbstractTab(body, abstract, meta, viewer, text) {
  if (!abstract) { body.append(h("div", { class: "notice info" }, "The abstract for this lease is not available yet.")); return; }
  if (abstract.is_lease === false) body.append(h("div", { class: "notice err" }, "This document does not look like a commercial lease, so the abstract below may not be meaningful."));
  const s = abstract.stats || {};
  body.append(
    h("div", { class: "summary-box" }, h("div", { class: "one" }, abstract.one_line), h("div", {}, abstract.summary)),
    h("div", { class: "trust" },
      h("span", { class: "ok" }, `✓ ${s.verified}/${s.quotes} quotes verified`), h("span", {}, "word for word against the lease  |"),
      h("span", {}, `${s.fields_found}/${s.fields_total} terms found  |  ${s.model || "Claude"}${s.seconds ? `, ${s.seconds}s` : ""}`),
    ),
  );
  const met = abstract.metrics || {};
  const ls = await libraryStats();
  const cmp = (k, fmt, sameType = false) => {
    const md = median(ls.pick(k, sameType ? abstract.property_type : null));
    return md == null ? null : `Library median ${fmt(md)}`;
  };
  const metrics = [
    ["Square feet", fmtInt(met.rentable_sf), null],
    ["Initial term", fmtTerm(met.term_months), cmp("term_months", fmtTerm)],
    ["Year 1 base rent", fmtMoney(met.year1_base_rent_annual), null],
    ["Year 1 rent $/SF/yr", fmtPsf(met.year1_rent_psf_annual), cmp("year1_rent_psf_annual", fmtPsf, true)],
    ["Annual escalation", fmtPct(met.annual_escalation_pct), cmp("annual_escalation_pct", fmtPct)],
    ["Free rent", met.free_rent_months == null ? "n/a" : `${met.free_rent_months} mo`, null],
    ["Security deposit", fmtMoney(met.security_deposit_amount), null],
    ["Renewal options", met.renewal_option_count == null ? "n/a" : `${met.renewal_option_count}${met.renewal_option_years_each ? ` x ${met.renewal_option_years_each} yrs` : ""}`, null],
    ["Expense structure", STRUCT[met.expense_structure] || "n/a", null],
    ["Early termination", fmtBool(met.has_early_termination), null],
  ];
  body.append(h("div", { class: "metrics" }, metrics.map(([l, v, c]) => h("div", { class: "metric" }, h("span", {}, l), h("b", {}, v), c ? h("em", {}, c) : null))));

  let showMissing = false;
  const list = h("div", {});
  const toggle = h("label", { style: "font-size:13px;color:var(--ink-2);display:flex;gap:6px;align-items:center" }, h("input", { type: "checkbox", onchange: (e) => { showMissing = e.target.checked; draw(); } }), "Show terms not stated in the lease");
  const draw = () => {
    list.innerHTML = "";
    const groups = [...new Set(abstract.fields.map((f) => f.group))];
    for (const g of groups) {
      const rows = abstract.fields.filter((f) => f.group === g && (showMissing || f.found));
      if (!rows.length) continue;
      list.append(h("div", { class: "field-group" }, h("h4", {}, g), rows.map((f) => h("div", { class: `field-row ${f.found ? "" : "notfound"}` },
        h("div", { class: "label" }, f.label),
        h("div", { class: "value" }, f.value),
        h("div", {}, f.found && f.quote ? citeChip(f, viewer, text) : null),
      ))));
    }
  };
  body.append(toggle, list);
  draw();
}

async function ruleModal(ruleId) {
  const pb = await loadPlaybook();
  const r = pb.find((x) => x.id === ruleId);
  if (!r) { openModal(h("h3", {}, ruleId), h("p", {}, "This rule id is not in the current playbook.")); return; }
  const refs = (r.source_ids || []).map((sid) => state.refs.find((x) => x.id === sid)).filter(Boolean);
  openModal(
    h("h3", {}, `${r.id}: ${r.title}`),
    h("dl", {},
      h("dt", {}, "Severity"), h("dd", {}, h("span", { class: `sev ${r.severity}` }, r.severity)),
      h("dt", {}, "What to check"), h("dd", {}, r.what_to_check),
      h("dt", {}, "Flag if"), h("dd", {}, r.flag_if),
      h("dt", {}, "Why it matters"), h("dd", {}, r.why_it_matters),
      h("dt", {}, "Market norm"), h("dd", {}, r.market_norm),
      h("dt", {}, "Applies to"), h("dd", {}, (r.applies_to || []).join(", ")),
      h("dt", {}, "Sources"), h("dd", {}, refs.length ? h("ul", { style: "margin:0;padding-left:18px" }, refs.map((x) => h("li", {}, h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.title), ` (${x.publisher})`))) : "No external source; LeaseLens heuristic."),
    ),
  );
}

function renderFlagsTab(body, abstract, viewer, text, askAbout) {
  if (!abstract) { body.append(h("div", { class: "notice info" }, "No abstract available.")); return; }
  const order = { high: 0, medium: 1, low: 2 };
  const flags = [...(abstract.flags || [])].sort((a, b) => order[a.severity] - order[b.severity]);
  body.append(h("p", { class: "muted", style: "margin-top:0" }, "Owner-side issues found by checking the lease against the LeaseLens playbook (44 rules, 25 public sources). Click a rule id to see the rule and its sources."));
  if (!flags.length) body.append(h("div", { class: "notice info" }, "No playbook rule was triggered for this lease."));
  for (const f of flags) {
    body.append(h("div", { class: `flag ${f.severity}` },
      h("div", { class: "top" }, h("span", { class: "title" }, f.title), h("span", {}, h("span", { class: `sev ${f.severity}` }, f.severity), " ", h("button", { class: "rule", onclick: () => ruleModal(f.rule_id) }, f.rule_id))),
      h("div", { class: "finding" }, f.finding),
      h("div", { class: "actions" },
        f.quote ? citeChip({ ...f, label: f.title }, viewer, text) : h("span", { class: "muted", style: "font-size:12px" }, "Flag is about a missing protection"),
        h("button", { class: "btn small", onclick: () => askAbout(`Explain the "${f.title}" issue in this lease and what an owner could do about it.`) }, "Ask about this"),
      ),
    ));
  }
}

// ---------- answers with citations ----------
function renderAnswerInto(el, blocks, onCite) {
  const store = [];
  let s = "";
  for (const b of blocks) {
    s += b.text;
    if (b.citations?.length) {
      for (const c of b.citations) {
        const dup = store.findIndex((x) => x.doc === c.doc && x.leaseId === c.leaseId && x.start === c.start && x.end === c.end);
        const n = dup >= 0 ? dup + 1 : store.push(c);
        s += `⟦${n}⟧`;
      }
    }
  }
  let e = escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const lines = e.split("\n");
  let html = "", inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    const li = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (li) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${li[1]}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    if (!line) continue;
    html += `<p>${line.replace(/^#{1,4}\s*/, "")}</p>`;
  }
  if (inList) html += "</ul>";
  html = html.replace(/⟦(\d+)⟧/g, (m, n) => {
    const c = store[Number(n) - 1];
    const cls = c && (c.doc === "playbook" || c.doc === "table") ? "cnum pb" : "cnum";
    const tip = c ? escapeHtml((c.doc === "playbook" ? "Playbook: " : c.doc === "table" ? "Portfolio table: " : (c.title ? c.title + ": " : "")) + (c.cited_text || "").slice(0, 160)) : "";
    return `<button class="${cls}" data-c="${n}" title="${tip}">${n}</button>`;
  });
  el.innerHTML = html;
  el.querySelectorAll("button.cnum").forEach((b) => b.addEventListener("click", () => onCite(store[Number(b.dataset.c) - 1])));
  return store.length;
}

// Scroll an element into view inside its own scrolling pane, without jumping the whole page.
// The page itself only scrolls when the pane is off screen (stacked phone layout).
function revealIn(el, center) {
  const sc = el.closest(".viewer, .panel-body");
  if (!sc || sc.scrollHeight <= sc.clientHeight + 1) { el.scrollIntoView({ block: center ? "center" : "nearest", behavior: "smooth" }); return; }
  const r = el.getBoundingClientRect(), cr = sc.getBoundingClientRect();
  let top = sc.scrollTop;
  if (center) top += r.top - cr.top - (sc.clientHeight - Math.min(r.height, sc.clientHeight)) / 2;
  else if (r.bottom > cr.bottom) top += Math.min(r.bottom - cr.bottom, r.top - cr.top);
  else if (r.top < cr.top) top += r.top - cr.top;
  sc.scrollTo({ top, behavior: "smooth" });
  if (cr.top > window.innerHeight * 0.6 || cr.bottom < 80) sc.scrollIntoView({ block: "start", behavior: "smooth" });
}

function chatUI({ container, history, suggestions, endpoint, buildBody, onCite, onSources, feedbackKind, leaseId, prefill, placeholder }) {
  const sug = h("div", { class: "suggest" }, suggestions.map((sq) => h("button", { onclick: () => send(sq) }, sq)));
  const list = h("div", { class: "chat" });
  const ta = h("textarea", { rows: 1, placeholder: placeholder || "Ask a question", "aria-label": "Your question" });
  const btn = h("button", { class: "btn primary" }, "Ask");
  const composer = h("div", { class: "composer" }, ta, btn);
  container.append(sug, list, composer);

  const addUser = (q) => list.append(h("div", { class: "msg user" }, q));
  const addBot = (item) => {
    const content = h("div", {});
    const meta = h("div", { class: "meta" });
    const box = h("div", { class: "msg bot" }, content, meta);
    list.append(box);
    if (item) finishBot(content, meta, item);
    return { content, meta, box };
  };
  const finishBot = (content, meta, item) => {
    const n = renderAnswerInto(content, item.blocks, onCite);
    meta.innerHTML = "";
    const up = h("button", { title: "Helpful" }, "▲ Helpful");
    const down = h("button", { title: "Not helpful" }, "▼ Not helpful");
    const rate = (r, b) => { up.classList.remove("on"); down.classList.remove("on"); b.classList.add("on"); sendFeedback({ kind: feedbackKind, rating: r, leaseId, question: item.q, answer: item.a.slice(0, 600) }); toast("Thanks, feedback recorded for the pilot review."); };
    up.addEventListener("click", () => rate("up", up));
    down.addEventListener("click", () => rate("down", down));
    meta.append(h("span", {}, `${n} citation${n === 1 ? "" : "s"}${item.ms ? `  |  ${(item.ms / 1000).toFixed(1)}s` : ""}`), up, down);
  };
  for (const item of history) { addUser(item.q); addBot(item); }

  let busy = false;
  async function send(q) {
    q = (q || "").trim();
    if (!q || busy) return;
    busy = true; btn.disabled = true; ta.value = "";
    addUser(q);
    const { content, meta, box } = addBot(null);
    content.append(h("span", { class: "typing" }, h("i"), h("i"), h("i")));
    revealIn(box, false);
    let streamed = "";
    try {
      let finalEvt = null;
      await streamNDJSON(endpoint, buildBody(q, history.map(({ q, a }) => ({ q, a }))), (ev) => {
        if (ev.type === "delta") { streamed += ev.text; content.textContent = streamed; }
        else if (ev.type === "sources" && onSources) onSources(ev.sources);
        else if (ev.type === "final") finalEvt = ev;
        else if (ev.type === "error") throw new Error(ev.error);
      });
      if (!finalEvt) throw new Error("The answer was interrupted. Please try again.");
      const a = finalEvt.blocks.map((b) => b.text).join("");
      const item = { q, a, blocks: finalEvt.blocks, ms: finalEvt.ms };
      history.push(item);
      finishBot(content, meta, item);
    } catch (err) {
      content.innerHTML = "";
      content.append(h("div", { class: "notice err", style: "margin:0" }, err.message || "Something went wrong."));
    } finally {
      busy = false; btn.disabled = false; ta.focus();
    }
  }
  btn.addEventListener("click", () => send(ta.value));
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(ta.value); } });
  if (prefill) send(prefill);
  return { send };
}

function renderAskTab(body, ctx) {
  const t = ctx.propertyType;
  const suggestions = [
    "Can the tenant assign or sublease without the landlord's consent?",
    "Who pays for HVAC repair and replacement?",
    "Summarize the renewal options and how renewal rent is set.",
    "What are the monetary and non-monetary default cure periods?",
    "What happens if the tenant holds over after expiration?",
    t === "retail" ? "Does the tenant have an exclusive use or co-tenancy right?" : t === "ground" ? "What happens to improvements at the end of the term?" : "Is there an early termination right, and what does it cost?",
  ];
  if (!state.chats[ctx.chatKey]) state.chats[ctx.chatKey] = [];
  body.append(h("p", { class: "muted", style: "margin-top:0" }, "Answers come only from this lease (plus the playbook for market context). Every sentence is cited; click a number to jump to the clause."));
  chatUI({
    container: body,
    history: state.chats[ctx.chatKey],
    suggestions,
    endpoint: "/api/ask",
    feedbackKind: "ask",
    leaseId: ctx.leaseId || "upload",
    prefill: ctx.prefill,
    placeholder: "Ask anything about this lease",
    buildBody: (q, history) => (ctx.leaseId ? { leaseId: ctx.leaseId, question: q, history } : { text: ctx.text, title: ctx.title, question: q, history }),
    onCite: (c) => {
      if (!c) return;
      if (c.doc === "lease") ctx.viewer.show(c.start, c.end, "Cited passage");
      else openModal(h("h3", {}, "From the LeaseLens playbook"), h("div", { class: "quote" }, c.cited_text || ""), h("p", { class: "muted" }, "The playbook provides market context. See the How it works page for its sources."));
    },
  });
}

// ---------- export ----------
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); });
}
async function exportExcel(meta, abstract) {
  const name = `LeaseLens-${(meta.tenant || meta.title || "lease").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40)}`;
  const abstractRows = [["Group", "Term", "Value", "Section", "Lease quote", "Quote verified"]].concat(
    abstract.fields.map((f) => [f.group, f.label, f.value, f.section, f.quote, f.found ? (f.loc ? (f.loc.match === "exact" ? "Yes" : "Partial") : "No") : ""]));
  const flagRows = [["Severity", "Rule", "Issue", "Finding", "Section", "Lease quote"]].concat(
    (abstract.flags || []).map((f) => [f.severity, f.rule_id, f.title, f.finding, f.section, f.quote]));
  const m = abstract.metrics || {};
  const metricRows = [["Metric", "Value"], ...Object.entries(m).map(([k, v]) => [k, v == null ? "" : v]), ["one_line", abstract.one_line], ["summary", abstract.summary], ["source", meta.source_url || "uploaded"]];
  try {
    if (!window.XLSX) await loadScript("https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js");
    const wb = XLSX.utils.book_new();
    const add = (rows, nm, widths) => { const ws = XLSX.utils.aoa_to_sheet(rows); ws["!cols"] = widths.map((w) => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, nm); };
    add(abstractRows, "Abstract", [22, 28, 60, 16, 80, 12]);
    add(flagRows, "Red flags", [10, 14, 34, 60, 16, 80]);
    add(metricRows, "Metrics", [28, 60]);
    XLSX.writeFile(wb, `${name}.xlsx`);
  } catch {
    const csv = abstractRows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `${name}.csv` });
    document.body.append(a); a.click(); a.remove();
  }
}
async function copyMemo(meta, abstract) {
  const lines = [`LEASE ABSTRACT: ${meta.title}`, abstract.one_line, "", abstract.summary, "", "KEY TERMS"];
  for (const f of abstract.fields.filter((x) => x.found)) lines.push(`- ${f.label}: ${f.value}${f.section ? ` (${f.section})` : ""}`);
  lines.push("", "OWNER RED FLAGS");
  for (const f of abstract.flags || []) lines.push(`- [${f.severity.toUpperCase()}] ${f.title}: ${f.finding} (${f.rule_id}${f.section ? ", " + f.section : ""})`);
  lines.push("", "Generated by LeaseLens. Verify key terms against the signed lease.");
  try { await navigator.clipboard.writeText(lines.join("\n")); toast("Summary memo copied to the clipboard."); }
  catch { openModal(h("h3", {}, "Summary memo"), h("textarea", { class: "fb", style: "min-height:300px" }, lines.join("\n"))); }
}

// ---------- upload ----------
// One in-flight load of mammoth's browser bundle. The jsDelivr "+esm" build
// fails in browsers; the prebuilt bundle assigns window.mammoth.
let mammothLoad;
function loadMammoth() {
  if (window.mammoth?.extractRawText) return Promise.resolve(window.mammoth);
  if (!mammothLoad) {
    mammothLoad = loadScript("https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js")
      .then(() => {
        if (!window.mammoth?.extractRawText) throw new Error("loader");
        return window.mammoth;
      })
      .catch((err) => {
        mammothLoad = null;
        if (err instanceof Error && err.message !== "loader") throw err;
        throw new Error("Could not load the Word reader. Check your connection and try again.");
      });
  }
  return mammothLoad;
}

async function extractDocx(file) {
  const mammoth = await loadMammoth();
  let result;
  try {
    result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  } catch {
    throw new Error("LeaseLens could not read this Word file. Save it as .docx (legacy .doc is not supported), or upload a PDF or plain text file, or paste the lease text below.");
  }
  const text = String(result?.value || "").replace(/\u0000/g, "").trim();
  if (!text) throw new Error("LeaseLens could not read any text from this Word file. It may be empty or image-only. Upload a text-based PDF or .docx, or paste the lease text below.");
  return text;
}

// True when a file was decoded as text but is still a zip/OLE/binary blob.
function looksBinary(text) {
  const sample = String(text || "").slice(0, 8000);
  if (!sample) return false;
  if (/^\uFEFF?PK[\u0003\u0005\u0007]/.test(sample)) return true;
  let bad = 0;
  for (const ch of sample) {
    const c = ch.codePointAt(0);
    if (c === 0xfffd || c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13)) bad++;
  }
  return bad / sample.length > 0.05;
}

async function extractPdf(file, onPage) {
  const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  let out = "";
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let line = "";
    const lines = [];
    for (const it of tc.items) {
      line += it.str;
      if (it.hasEOL) { lines.push(line); line = ""; }
    }
    if (line) lines.push(line);
    out += `\n\n[Page ${p}]\n\n` + lines.join("\n");
    if (onPage) onPage(p, doc.numPages);
  }
  return out.trim();
}

function renderUpload(app) {
  let text = "", title = "";
  const status = h("div", { class: "muted", style: "margin-top:8px;font-size:13px" });
  const err = h("div", {});
  const titleIn = h("input", { class: "text", placeholder: "Lease name (for example: 123 Main St, Suite 200, Acme Corp)" });
  const paste = h("textarea", { class: "paste", placeholder: "...or paste the full lease text here" });
  const fileIn = h("input", { type: "file", accept: ".pdf,.docx,.txt,.text,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown", class: "hidden" });
  const go = h("button", { class: "btn primary", disabled: true }, "Abstract this lease");
  const stepDefs = [["read", "Reading the document"], ["A", "Extracting parties, term, rent, and expenses"], ["B", "Extracting rights, security, and risk terms"], ["C", "Checking terms against the 44-rule owner playbook"], ["verify", "Verifying every quote word for word against the text"]];
  const steps = h("ol", { class: "steps" }, stepDefs.map(([k, l]) => h("li", { dataset: { k } }, h("span", { class: "dot" }), l)));
  const setStep = (k, st) => { const li = steps.querySelector(`li[data-k="${k}"]`); if (li) { li.classList.remove("doing", "done"); if (st) li.classList.add(st); if (st === "done") li.querySelector(".dot").textContent = "✓"; } };

  const ready = () => {
    text = (paste.value || text || "").trim();
    go.disabled = text.length < 1500;
    status.textContent = text ? `${text.length.toLocaleString()} characters ready${text.length < 1500 ? " (too short to be a lease)" : ""}.` : "";
  };
  paste.addEventListener("input", () => { text = paste.value; ready(); });

  const handleFile = async (f) => {
    if (!f) return;
    err.innerHTML = "";
    title = titleIn.value || f.name.replace(/\.[^.]+$/, "");
    titleIn.value = title;
    const name = f.name || "";
    const type = f.type || "";
    try {
      let extracted;
      if (/\.pdf$/i.test(name) || type === "application/pdf") {
        status.textContent = "Reading PDF...";
        extracted = await extractPdf(f, (p, n) => (status.textContent = `Reading PDF page ${p} of ${n}...`));
        if (extracted.replace(/\[Page \d+\]/g, "").trim().length < 1500) throw new Error("This PDF has little or no selectable text (it may be a scan). OCR is on the roadmap; for now please use a text-based PDF, a Word .docx, or paste the text.");
      } else if (/\.docx$/i.test(name) || type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
        status.textContent = "Reading Word document...";
        extracted = await extractDocx(f);
      } else if (/\.doc$/i.test(name) || type === "application/msword") {
        throw new Error("Legacy Word .doc files are not supported. Save the lease as .docx, or upload a PDF or plain text file, or paste the lease text below.");
      } else if (/\.(txt|text|md)$/i.test(name) || (type.startsWith("text/") && type !== "text/html")) {
        extracted = await f.text();
        if (/^\uFEFF?%PDF-/.test(extracted)) throw new Error("This file is a PDF. Upload it with a .pdf name so LeaseLens can extract the text, or paste the lease text below.");
      } else {
        throw new Error("Unsupported file type. Please upload a PDF, a Word .docx, or a plain text file, or paste the lease text below.");
      }
      if (looksBinary(extracted)) throw new Error("LeaseLens could not read this file as text. Please upload a PDF, a Word .docx, or a plain text file, or paste the lease text below.");
      text = extracted.trim();
      paste.value = text;
      ready();
    } catch (e) {
      text = "";
      paste.value = "";
      ready();
      err.append(h("div", { class: "notice err" }, e.message || "Could not read that file."));
    }
  };
  fileIn.addEventListener("change", () => {
    const chosen = fileIn.files && fileIn.files[0];
    fileIn.value = "";
    handleFile(chosen);
  });
  const drop = h("div", { class: "drop", onclick: () => fileIn.click() },
    h("div", { style: "font-size:34px" }, "⇧"),
    h("h3", {}, "Drop a lease PDF, Word (.docx), or text file here"),
    h("div", { class: "muted" }, "or click to choose a file. Word .docx, plain text, or text-based PDFs up to about 150 pages."),
  );
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); handleFile(e.dataTransfer.files[0]); });

  const sampleBtn = h("button", { class: "btn", onclick: async () => {
    const id = "office-republic-bank-louisville-2020";
    titleIn.value = "Sample: Republic Bank office lease, Louisville KY (live run)";
    paste.value = await loadText(id);
    text = paste.value;
    ready();
    toast("Sample lease loaded. Click Abstract this lease to run it live.");
  } }, "Load a sample lease to run live");

  go.addEventListener("click", async () => {
    err.innerHTML = "";
    title = titleIn.value.trim() || "Uploaded lease";
    text = (paste.value || text).trim();
    go.disabled = true;
    stepDefs.forEach(([k]) => setStep(k, null));
    setStep("read", "done");
    ["A", "B", "C"].forEach((k) => setStep(k, "doing"));
    const t0 = Date.now();
    const timer = setInterval(() => (status.textContent = `Working... ${Math.round((Date.now() - t0) / 1000)}s (usually 40 to 90 seconds)`), 500);
    try {
      let abstract = null;
      await streamNDJSON("/api/abstract", { text, title }, (ev) => {
        if (ev.type === "progress" && ["A", "B", "C"].includes(ev.step)) setStep(ev.step, "done");
        if (ev.type === "final") abstract = ev.abstract;
        if (ev.type === "error") throw new Error(ev.error);
      });
      if (!abstract) throw new Error("The abstract did not complete. Please try again.");
      setStep("verify", "done");
      state.upload = { meta: { id: "upload", title, property_type: abstract.property_type }, text, abstract };
      state.chats.upload = [];
      try { sessionStorage.setItem("leaselens-upload", JSON.stringify(state.upload)); } catch {}
      clearInterval(timer);
      location.hash = "#/lease/upload";
    } catch (e) {
      clearInterval(timer);
      ["A", "B", "C"].forEach((k) => setStep(k, null));
      status.textContent = "";
      err.append(h("div", { class: "notice err" }, e.message));
      go.disabled = false;
    }
  });

  app.append(
    h("div", { class: "ws-head" }, h("div", {}, h("h1", {}, "Abstract a lease"), h("div", { class: "sub" }, "Upload any commercial lease. LeaseLens returns 41 cited terms, owner-side red flags, and a Q&A workspace, usually in about a minute."))),
    h("div", { class: "upload-grid" },
      h("div", { class: "card" }, drop, fileIn, h("div", { style: "margin:12px 0 6px;font-weight:600;font-size:13px" }, "Lease name"), titleIn, h("div", { style: "margin-top:12px" }, paste), status,
        h("div", { class: "cta-row", style: "margin-top:12px" }, go, sampleBtn), err),
      h("div", { class: "card" }, h("h3", { style: "margin-top:0" }, "What happens"), steps,
        h("div", { class: "notice info" }, "Privacy: the text is sent to the AI model only to build your abstract. LeaseLens does not save uploads; the result lives in this browser tab. Do not upload documents you are not permitted to share."),
        h("div", { class: "notice info" }, "Pilot limits: text-based PDFs, Word .docx, or plain text, up to 400,000 characters, 25 analyses per hour. Scanned PDFs need OCR, which is on the roadmap."),
      ),
    ),
  );
}

// ---------- portfolio ----------
async function renderPortfolio(app) {
  const idx = await loadIndex();
  const abs = await Promise.all(idx.map((m) => loadAbstract(m.id)));
  const rows = idx.map((m, i) => {
    const a = abs[i]; const met = a?.metrics || {}; const fc = flagCounts(a);
    return { id: m.id, tenant: m.tenant, city: `${m.city || ""}${m.state ? ", " + m.state : ""}`, type: m.property_type, sf: met.rentable_sf ?? m.rentable_sf, term: met.term_months, psf: met.year1_rent_psf_annual, esc: met.annual_escalation_pct, struct: STRUCT[met.expense_structure] || "n/a", opts: met.renewal_option_count, term_opt: met.has_early_termination, high: fc.high, flags: fc.total };
  });
  const cols = [
    ["tenant", "Tenant", (r) => r.tenant], ["city", "City", (r) => r.city], ["type", "Type", (r) => r.type],
    ["sf", "SF", (r) => fmtInt(r.sf), "num"], ["term", "Term", (r) => fmtTerm(r.term), "num"], ["psf", "Yr 1 $/SF", (r) => fmtPsf(r.psf), "num"],
    ["esc", "Escalation", (r) => fmtPct(r.esc), "num"], ["struct", "Expenses", (r) => r.struct], ["opts", "Renewals", (r) => (r.opts == null ? "n/a" : r.opts), "num"],
    ["term_opt", "Early term.", (r) => fmtBool(r.term_opt)], ["high", "High flags", (r) => r.high, "num"],
  ];
  let sortKey = "tenant", dir = 1;
  const tbody = h("tbody");
  const thead = h("thead", {}, h("tr", {}, cols.map(([k, l]) => h("th", { onclick: () => { dir = sortKey === k ? -dir : 1; sortKey = k; draw(); } }, l))));
  const draw = () => {
    tbody.innerHTML = "";
    [...rows].sort((a, b) => { const x = a[sortKey], y = b[sortKey]; if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * dir; })
      .forEach((r) => tbody.append(h("tr", { onclick: () => (location.hash = `#/lease/${r.id}`) }, cols.map(([k, , f, cls]) => h("td", { class: cls || "" }, String(f(r)))))));
  };
  draw();

  const sourcesBox = h("div", { class: "sources" }, h("p", { class: "muted" }, "Ask a question to see which clauses LeaseLens retrieved."));
  const showSources = (sources) => {
    state.portfolioSources = sources;
    sourcesBox.innerHTML = "";
    sourcesBox.append(h("p", { class: "muted", style: "margin-top:0" }, `Top ${sources.length} clauses retrieved by keyword relevance (BM25) from all ${idx.length} leases, plus the abstract table:`),
      h("ol", {}, sources.map((s) => h("li", {}, h("a", { href: `#/lease/${s.leaseId}?s=${s.start}&e=${s.end}&label=Retrieved%20clause` }, s.title), h("span", { class: "muted" }, `  score ${s.score}`)))));
  };
  if (state.portfolioSources.length) showSources(state.portfolioSources);

  const chatBox = h("div", { class: "panel-body", style: "max-height:none" });
  app.append(
    h("div", { class: "ws-head" }, h("div", {}, h("h1", {}, "Portfolio Q&A"), h("div", { class: "sub" }, `Ask across all ${idx.length} leases. LeaseLens retrieves the most relevant clauses from the full lease texts, combines them with the abstract table, and cites every answer.`)),
      h("div", { class: "ws-actions" }, h("button", { class: "btn", onclick: () => exportPortfolio(rows) }, "Export table to Excel"))),
    h("div", { class: "table-wrap" }, h("table", { class: "ptable" }, thead, tbody)),
    h("div", { class: "portfolio-grid" },
      h("div", { class: "panel" }, h("div", { class: "tabs" }, h("button", { class: "active" }, "Ask the portfolio")), chatBox),
      h("div", { class: "panel" }, h("div", { class: "tabs" }, h("button", { class: "active" }, "Retrieved clauses")), h("div", { class: "panel-body" }, sourcesBox)),
    ),
  );
  chatUI({
    container: chatBox,
    history: state.portfolioChat,
    suggestions: [
      "Which leases give the tenant an early termination right, and on what terms?",
      "Compare the renewal options across the industrial leases.",
      "Which leases have the weakest security (deposit, letter of credit, or guaranty)?",
      "Which leases make the landlord responsible for roof or structural repairs?",
      "Rank the leases by annual rent escalation.",
    ],
    endpoint: "/api/portfolio",
    feedbackKind: "portfolio",
    leaseId: "portfolio",
    placeholder: "Ask a question across all leases",
    buildBody: (q, history) => ({ question: q, history }),
    onSources: showSources,
    onCite: (c) => {
      if (!c || !c.leaseId) return;
      if (c.doc === "lease") location.hash = `#/lease/${c.leaseId}?s=${c.start}&e=${c.end}&label=Cited%20passage`;
      else location.hash = `#/lease/${c.leaseId}`;
    },
  });
}
async function exportPortfolio(rows) {
  const data = [["Tenant", "City", "Type", "SF", "Term (months)", "Year 1 $/SF/yr", "Escalation %", "Expense structure", "Renewal options", "Early termination", "High flags", "Total flags"],
    ...rows.map((r) => [r.tenant, r.city, r.type, r.sf, r.term, r.psf, r.esc, r.struct, r.opts, fmtBool(r.term_opt), r.high, r.flags])];
  try {
    if (!window.XLSX) await loadScript("https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "Portfolio");
    XLSX.writeFile(wb, "LeaseLens-portfolio.xlsx");
  } catch { toast("Excel export is unavailable right now."); }
}

// ---------- about ----------
const ARCH_SVG = `<svg class="arch" viewBox="0 0 760 420" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI, Arial, sans-serif" font-size="12">
<defs><marker id="ar" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#5b6b7a"/></marker></defs>
<rect x="10" y="20" width="150" height="56" rx="10" fill="#e8eefb" stroke="#9fb3dd"/><text x="85" y="44" text-anchor="middle" font-weight="700">PDF, Word, or text</text><text x="85" y="62" text-anchor="middle" fill="#44515e">browser extracts text</text>
<rect x="200" y="20" width="160" height="56" rx="10" fill="#0b2540"/><text x="280" y="44" text-anchor="middle" fill="#fff" font-weight="700">LeaseLens API</text><text x="280" y="62" text-anchor="middle" fill="#cfdbe6">Vercel serverless</text>
<rect x="400" y="8" width="170" height="30" rx="8" fill="#e6f6f4" stroke="#7fd0c6"/><text x="485" y="28" text-anchor="middle">Call A: parties, term, rent</text>
<rect x="400" y="44" width="170" height="30" rx="8" fill="#e6f6f4" stroke="#7fd0c6"/><text x="485" y="64" text-anchor="middle">Call B: rights, risk terms</text>
<rect x="400" y="80" width="170" height="30" rx="8" fill="#e6f6f4" stroke="#7fd0c6"/><text x="485" y="100" text-anchor="middle">Call C: metrics + red flags</text>
<text x="485" y="128" text-anchor="middle" fill="#44515e">Claude Opus 5.5, JSON schema outputs</text>
<rect x="605" y="20" width="145" height="56" rx="10" fill="#fff6e0" stroke="#e5c84a"/><text x="677" y="44" text-anchor="middle" font-weight="700">Quote verifier</text><text x="677" y="62" text-anchor="middle" fill="#44515e">match each quote to text</text>
<rect x="605" y="100" width="145" height="44" rx="10" fill="#fff" stroke="#9fb0bf"/><text x="677" y="127" text-anchor="middle" font-weight="700">Cited abstract</text>
<line x1="160" y1="48" x2="198" y2="48" stroke="#5b6b7a" marker-end="url(#ar)"/><line x1="360" y1="48" x2="398" y2="40" stroke="#5b6b7a" marker-end="url(#ar)"/>
<line x1="570" y1="58" x2="603" y2="50" stroke="#5b6b7a" marker-end="url(#ar)"/><line x1="677" y1="76" x2="677" y2="98" stroke="#5b6b7a" marker-end="url(#ar)"/>
<rect x="10" y="190" width="200" height="96" rx="10" fill="#f6f8fc" stroke="#c6d1e6"/><text x="110" y="212" text-anchor="middle" font-weight="700">Knowledge base</text><text x="110" y="232" text-anchor="middle">11 real SEC-filed leases</text><text x="110" y="250" text-anchor="middle">44-rule owner playbook</text><text x="110" y="268" text-anchor="middle">25 public legal and CRE sources</text>
<rect x="250" y="176" width="220" height="56" rx="10" fill="#e6f6f4" stroke="#7fd0c6"/><text x="360" y="200" text-anchor="middle" font-weight="700">Single-lease Q&amp;A</text><text x="360" y="218" text-anchor="middle" fill="#44515e">full lease + playbook, prompt cached</text>
<rect x="250" y="246" width="220" height="56" rx="10" fill="#e6f6f4" stroke="#7fd0c6"/><text x="360" y="270" text-anchor="middle" font-weight="700">Portfolio Q&amp;A (RAG)</text><text x="360" y="288" text-anchor="middle" fill="#44515e">BM25 over clause chunks + table</text>
<rect x="510" y="206" width="240" height="66" rx="10" fill="#0b2540"/><text x="630" y="232" text-anchor="middle" fill="#fff" font-weight="700">Claude Opus 5.5 + Citations API</text><text x="630" y="252" text-anchor="middle" fill="#cfdbe6">every sentence tied to source span</text>
<line x1="210" y1="226" x2="248" y2="206" stroke="#5b6b7a" marker-end="url(#ar)"/><line x1="210" y1="250" x2="248" y2="272" stroke="#5b6b7a" marker-end="url(#ar)"/>
<line x1="470" y1="204" x2="508" y2="230" stroke="#5b6b7a" marker-end="url(#ar)"/><line x1="470" y1="274" x2="508" y2="250" stroke="#5b6b7a" marker-end="url(#ar)"/>
<rect x="250" y="340" width="500" height="56" rx="10" fill="#fff" stroke="#9fb0bf"/><text x="500" y="364" text-anchor="middle" font-weight="700">Answer with clickable citations</text><text x="500" y="382" text-anchor="middle" fill="#44515e">click a number to highlight the exact clause in the lease viewer</text>
<line x1="630" y1="272" x2="630" y2="338" stroke="#5b6b7a" marker-end="url(#ar)"/>
</svg>`;

// Opus 5.5 list prices per million tokens: $4 input, $20 output, $5 cache write, $0.20 cache read.
function avgCostText(abs) {
  const c = abs.map((a) => { const u = a.stats?.usage || {}; return ((u.input_tokens || 0) * 4 + (u.output_tokens || 0) * 20 + (u.cache_creation_input_tokens || 0) * 5 + (u.cache_read_input_tokens || 0) * 0.2) / 1e6; });
  return c.length ? `$${(c.reduce((s, x) => s + x, 0) / c.length).toFixed(2)}` : "n/a";
}
function medianSecondsText(abs) {
  const s = abs.map((a) => a.stats?.seconds).filter((x) => x).sort((x, y) => x - y);
  return s.length ? `${Math.round(s[Math.floor(s.length / 2)])} seconds` : "n/a";
}

async function renderAbout(app) {
  const [ev, idx, pb] = await Promise.all([loadEval(), loadIndex(), loadPlaybook()]);
  const abs = (await Promise.all(idx.map((m) => loadAbstract(m.id)))).filter(Boolean);
  const q = abs.reduce((s, a) => s + a.stats.quotes, 0), v = abs.reduce((s, a) => s + a.stats.verified, 0);
  const fb = h("textarea", { class: "fb", placeholder: "What worked, what did not, and what would make LeaseLens useful for your leases?" });
  const evalCard = h("div", { class: "card" }, h("h3", {}, "Evaluation"));
  if (ev && ev.rows) {
    evalCard.append(h("p", { class: "muted", style: "margin-top:0" }, ev.description || ""),
      h("table", { class: "eval" }, h("thead", {}, h("tr", {}, (ev.columns || ["Metric", "LeaseLens", "Baseline"]).map((c) => h("th", {}, c)))),
        h("tbody", {}, ev.rows.map((r) => h("tr", {}, r.map((c, i) => h("td", { class: i ? "num" : "" }, String(c))))))),
      ev.notes ? h("p", { class: "muted", style: "font-size:12.5px" }, ev.notes) : null);
  } else {
    evalCard.append(h("p", {}, `Quote verification across the library: ${v} of ${q} quoted clauses (${q ? ((v / q) * 100).toFixed(1) : "n/a"}%) were found word for word in the source lease.`));
  }
  app.append(
    h("div", { class: "ws-head" }, h("div", {}, h("h1", {}, "How LeaseLens works"), h("div", { class: "sub" }, "The problem, the design, how we check the AI, and what it cannot do yet."))),
    h("div", { class: "about" },
      h("div", { class: "card" }, h("h3", {}, "The problem"),
        h("p", {}, "A commercial lease runs 30 to 100+ pages, and the terms that drive value (rent steps, renewal and termination rights, expense pass-throughs, repair duties, assignment rights) are scattered and worded differently in every landlord's form. Owners need those terms in a consistent, checkable format to underwrite, finance, sell, and manage the property."),
        h("p", {}, "Large institutions buy enterprise lease-abstraction software or outsource to abstraction teams. Small and mid-size owners, family offices, and their asset managers usually do it by hand, or not at all."),
        h("h3", {}, "Who it is for"),
        h("ul", {}, h("li", {}, "Owners and family offices with roughly 5 to 200 commercial leases"), h("li", {}, "Asset managers and acquisition analysts reviewing a rent roll in due diligence"), h("li", {}, "Property managers who need quick, cited answers to tenant questions"))),
      h("div", { class: "card" }, h("h3", {}, "Why generative AI (and not keyword rules)"),
        h("ul", {},
          h("li", {}, "Lease language is unstructured and inconsistent: the same right appears as \"extension\", \"renewal\", or \"option to extend\", often split across sections and exhibits. Rules and keyword search miss it."),
          h("li", {}, "An LLM can read the whole lease at once (Claude's 1M-token context holds even the longest lease here), reason about definitions and cross-references, and explain terms in plain English."),
          h("li", {}, "The risk with LLMs is invented answers. LeaseLens is designed around that risk: every value carries a verbatim quote that code checks against the lease, and every Q&A sentence is tied to a source span by the Citations API."),
        ),
        h("h3", {}, "What makes it better than a general chatbot"),
        h("ul", {},
          h("li", {}, "Same 41-field schema for every lease, so leases compare side by side and export to Excel"),
          h("li", {}, "Quote verification: values whose quote cannot be found are marked, not hidden"),
          h("li", {}, "Owner-side red flags tied to a written, sourced playbook rule"),
          h("li", {}, "Portfolio questions across all leases with retrieval, not one PDF at a time"),
        )),
      h("div", { class: "card", style: "grid-column: 1 / -1" }, h("h3", {}, "Architecture"), h("div", { html: ARCH_SVG })),
      h("div", { class: "card" }, h("h3", {}, "Knowledge base and grounding"),
        h("ul", {},
          h("li", {}, `${idx.length} real commercial leases (office, retail, industrial, ground) filed as exhibits with the SEC, with links to each original filing`),
          h("li", {}, `${pb.length}-rule owner-side playbook, each rule with a flag condition, severity, market norm, and its sources (${state.refs?.length || 0} public legal and CRE references). Thresholds without a public source are labeled as LeaseLens heuristics.`),
          h("li", {}, "Abstracts: three structured-output calls in parallel per lease, then a deterministic verifier that locates every quote in the source text"),
          h("li", {}, "Single-lease Q&A: the full lease and the playbook go into context with prompt caching; the Citations API returns the exact character span behind each sentence"),
          h("li", {}, "Portfolio Q&A: lexical retrieval (BM25 with lease-term synonyms) over clause chunks of all leases, plus the abstract table, then a cited answer"),
        )),
      evalCard,
      h("div", { class: "card" }, h("h3", {}, "Limits (what the pilot cannot do yet)"),
        h("ul", {},
          h("li", {}, "Scanned PDFs need OCR first; the pilot reads text-based PDFs, Word .docx, and plain text"),
          h("li", {}, "Amendments are read as separate documents; it does not merge an amendment chain into one current-state abstract"),
          h("li", {}, "Numeric metrics are extracted by the model and can be wrong when the lease states rent in unusual ways; the cited quote is the source of truth"),
          h("li", {}, "Portfolio retrieval is keyword based; a question phrased very differently from the lease wording can miss a clause (semantic embeddings are on the roadmap)"),
          h("li", {}, "Market norms in the playbook are general US ranges from the cited sources, not local market data"),
          h("li", {}, "Not legal advice. Use it to find and read the right clauses faster, then confirm with the signed lease and counsel"),
        )),
      h("div", { class: "card" }, h("h3", {}, "Privacy and cost"),
        h("ul", {},
          h("li", {}, "Uploaded leases are processed in memory and not stored by LeaseLens; results stay in the browser tab"),
          h("li", {}, `Model: Claude Opus 5.5 through the Anthropic API. Across the library, an abstract averaged ${avgCostText(abs)} of model usage at list prices and took a median of ${medianSecondsText(abs)}; a follow-up question costs a few cents`),
          h("li", {}, "Pilot guardrails: per-visitor rate limits, input size caps, and refusal fallback"),
        ),
        h("h3", {}, "Pilot feedback"),
        h("p", { class: "muted" }, "Testing LeaseLens? Tell us what to fix. Answers can also be rated with the Helpful buttons."),
        fb,
        h("div", { style: "margin-top:8px" }, h("button", { class: "btn primary", onclick: () => { if (!fb.value.trim()) return toast("Type a comment first."); sendFeedback({ kind: "general", comment: fb.value.trim() }); fb.value = ""; toast("Thank you. Feedback recorded."); } }, "Send feedback"))),
    ),
  );
}

route();
