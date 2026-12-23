// Compact offline single-file HTML morning report for RoundTrip.
// render(report, events) -> standalone HTML string (inline CSS/JS/SVG, no remote assets).

import { runtimeLabel } from "./review.mjs";

const ESC = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const str = (v) =>
  v == null
    ? ""
    : typeof v === "string"
      ? v
      : typeof v === "object"
        ? JSON.stringify(v)
        : String(v);
const show = (v) => (v == null ? "—" : v === "" ? "(empty)" : str(v));
const num = (v) =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : "—";
const clip = (v, n = 14) => {
  const s = show(v);
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};
const pad = (n) => String(n).padStart(2, "0");

function fmtTime(iso) {
  if (iso == null || iso === "") return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function fmtDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms > 0 && ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    sec = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

function tone(v) {
  const s = str(v).toLowerCase();
  if (/block|fail|reject|error|unverified/.test(s)) return "bad";
  if (/pass|approv|ok|clear|ready/.test(s)) return "good";
  return "";
}

// Real pair only: order_id findings for two distinct rows that share one actual
// XLSX value while carrying distinct expected values from the original CSV.
function findPair(findings) {
  const groups = new Map();
  for (const f of Array.isArray(findings) ? findings : []) {
    if (!f || f.field !== "order_id" || f.row == null) continue;
    if (f.expected == null || f.actual == null) continue;
    if (typeof f.expected === "object" || typeof f.actual === "object")
      continue;
    const key = String(f.actual);
    if (!groups.has(key)) groups.set(key, { actual: f.actual, rows: [] });
    const g = groups.get(key);
    if (g.rows.some((x) => String(x.row) === String(f.row))) continue;
    g.rows.push({ row: f.row, expected: f.expected, code: f.code });
  }
  for (const g of groups.values()) {
    if (g.rows.length < 2) continue;
    for (let i = 0; i < g.rows.length; i++) {
      for (let j = i + 1; j < g.rows.length; j++) {
        if (String(g.rows[i].expected) !== String(g.rows[j].expected)) {
          return { actual: g.actual, rows: [g.rows[i], g.rows[j]] };
        }
      }
    }
  }
  return null;
}

function findingTable(list, opts = {}) {
  const rows = list
    .map((f) => {
      const field = f && f.field != null ? str(f.field) : "";
      return (
        `<tr${opts.filterable ? ` data-field="${esc(field)}"` : ""}>` +
        `<td>${esc(show(f && f.row))}</td>` +
        `<td><code>${esc(show(f && f.field))}</code></td>` +
        `<td class="mono">${esc(show(f && f.expected))}</td>` +
        `<td class="mono">${esc(show(f && f.actual))}</td>` +
        `<td><code>${esc(show(f && f.code))}</code></td></tr>`
      );
    })
    .join("");
  const body = rows
    ? rows +
      (opts.filterable
        ? '<tr id="findings-empty" hidden><td colspan="5" class="empty">No findings for this field.</td></tr>'
        : "")
    : `<tr><td colspan="5" class="empty">${esc(opts.emptyText || "No findings recorded.")}</td></tr>`;
  return (
    `<div class="table-wrap"><table${opts.id ? ` id="${opts.id}"` : ""}><thead><tr>` +
    "<th>Row</th><th>Field</th><th>Expected (CSV)</th><th>Actual (XLSX)</th><th>Code</th>" +
    `</tr></thead><tbody>${body}</tbody></table></div>`
  );
}

function logTable(log) {
  const head =
    "<thead><tr><th>Time</th><th>Event</th><th>Details</th></tr></thead>";
  if (!log.length) {
    return `<div class="table-wrap"><table>${head}<tbody><tr><td colspan="3" class="empty">No run log events recorded.</td></tr></tbody></table></div>`;
  }
  const rows = log
    .map((e) => {
      const ev = e && typeof e === "object" ? e : { value: e };
      const details = Object.keys(ev)
        .filter((k) => k !== "ts" && k !== "type")
        .map(
          (k) =>
            `${k}=${ev[k] && typeof ev[k] === "object" ? JSON.stringify(ev[k]) : String(ev[k])}`,
        )
        .join(" · ");
      return `<tr><td class="mono">${esc(fmtTime(ev.ts))}</td><td><code>${esc(show(ev.type))}</code></td><td class="mono">${esc(details || "—")}</td></tr>`;
    })
    .join("");
  return `<div class="table-wrap"><table>${head}<tbody>${rows}</tbody></table></div>`;
}

function compactDiagram(pair) {
  const ids = pair.rows
    .map((r) => `<span class="val">${esc(r.expected)}</span>`)
    .join("");
  return `<div class="stack">
    <section>Original CSV${ids}</section>
    <div class="flow">↓</div>
    <section class="layer-before dst-bad">XLSX · one shared value<span class="val">${esc(pair.actual)}</span></section>
    <section class="layer-after dst-good">XLSX · two distinct IDs${ids}</section>
  </div>`;
}

function svgDiagram(pair) {
  const [a, b] = pair.rows;
  const W = 720,
    H = 300,
    LX = 18,
    LW = 252,
    RX = 450,
    BH = 78;
  const y1 = 56,
    y2 = 172,
    c1 = y1 + BH / 2,
    c2 = y2 + BH / 2,
    ry = 111,
    rc = ry + BH / 2;
  const x1 = LX + LW,
    x2 = RX;
  const bez = (sy, ey) =>
    `M${x1} ${sy} C${x1 + (x2 - x1) * 0.5} ${sy} ${x2 - (x2 - x1) * 0.5} ${ey} ${x2} ${ey}`;
  const box = (cls, x, y, label, value) =>
    `<g class="${cls}"><title>${esc(`${label}: ${show(value)}`)}</title>` +
    `<rect x="${x}" y="${y}" width="${LW}" height="${BH}" rx="14"/>` +
    `<text class="lbl" x="${x + 16}" y="${y + 25}">${esc(label)}</text>` +
    `<text class="val" x="${x + 16}" y="${y + 55}">${esc(clip(value, 20))}</text></g>`;
  const dot = (cls, x, y) =>
    `<circle class="${cls}" cx="${x}" cy="${y}" r="4"/>`;
  const before =
    '<g class="layer layer-before">' +
    `<text class="hdr" x="${LX}" y="34">Original CSV</text>` +
    `<text class="hdr" x="${RX}" y="34">XLSX before repair</text>` +
    `<path class="edge-bad" d="${bez(c1, rc)}"/><path class="edge-bad" d="${bez(c2, rc)}"/>` +
    dot("dot-bad", x1, c1) +
    dot("dot-bad", x1, c2) +
    dot("dot-bad", x2, rc) +
    box("src", LX, y1, `CSV row ${show(a.row)}`, a.expected) +
    box("src", LX, y2, `CSV row ${show(b.row)}`, b.expected) +
    box("dst-bad", RX, ry, "XLSX cell", pair.actual) +
    '<text class="badge-txt-bad" x="360" y="292" text-anchor="middle">Two source IDs collapse into one XLSX value</text>' +
    "</g>";
  const after =
    '<g class="layer layer-after">' +
    `<text class="hdr" x="${LX}" y="34">Original CSV</text>` +
    `<text class="hdr" x="${RX}" y="34">XLSX after repair</text>` +
    `<path class="edge-good" d="${bez(c1, c1)}"/><path class="edge-good" d="${bez(c2, c2)}"/>` +
    dot("dot-good", x1, c1) +
    dot("dot-good", x1, c2) +
    dot("dot-good", x2, c1) +
    dot("dot-good", x2, c2) +
    box("src", LX, y1, `CSV row ${show(a.row)}`, a.expected) +
    box("src", LX, y2, `CSV row ${show(b.row)}`, b.expected) +
    box("dst-good", RX, y1, `XLSX row ${show(a.row)}`, a.expected) +
    box("dst-good", RX, y2, `XLSX row ${show(b.row)}`, b.expected) +
    '<text class="badge-txt-good" x="360" y="292" text-anchor="middle">Distinct source IDs preserved after repair</text>' +
    "</g>";
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Order ID collision diagram for CSV rows ${show(a.row)} and ${show(b.row)}`)}">${before}${after}</svg>`;
}

const ARROWS =
  '<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M25.5 13.5A10.5 10.5 0 0 0 7 11.5"/><path d="M7 5.5v6h6"/>' +
  '<path d="M6.5 18.5A10.5 10.5 0 0 0 25 20.5"/><path d="M25 26.5v-6h-6"/></svg>';

const CSS = `
:root{--ink:#10231b;--green:#0f3d2e;--mint:#e8f6ee;--mint2:#f4fbf7;--line:#d5e7dd;--coral:#e8654f;--coral-soft:#fff1ee;--ok:#1e8e5a;--muted:#5b7268}
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:var(--ink)}
body{overflow-wrap:anywhere;padding:28px 20px 48px;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.wrap{max-width:960px;margin:0 auto}
.top{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:26px}
.brand{display:flex;align-items:center;gap:10px;color:var(--green);font-weight:700;font-size:18px;letter-spacing:-.01em}
.brand svg{display:block;flex:none}
.dl{appearance:none;border:1px solid var(--green);background:var(--green);color:#fff;font-weight:600;font-size:13px;padding:10px 16px;border-radius:999px;cursor:pointer}
.dl:hover{background:#0a2e22}
h1{font-family:Georgia,"Times New Roman",serif;font-weight:500;font-size:clamp(34px,6vw,52px);letter-spacing:-.02em;line-height:1.05;color:var(--green);margin:0 0 10px}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;font-size:13px;color:var(--muted)}
.meta .ts{font-size:12px}
.badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--mint2);color:var(--green);border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600;letter-spacing:.01em}
.badge.bad{border-color:#f0b5aa;background:var(--coral-soft);color:#a33b2a}
.badge.good{border-color:#b4e0c7;background:#eefaf3;color:#146c44}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:var(--line);border:1px solid var(--line);border-radius:16px;overflow:hidden;margin:24px 0 22px}
.stat{background:var(--mint);padding:18px 20px}
.stat .value{font-family:Georgia,"Times New Roman",serif;font-size:34px;line-height:1.1;color:var(--green)}
.stat .label{margin-top:6px;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.card{border:1px solid var(--line);border-radius:16px;padding:20px;background:#fff;margin-bottom:18px}
.card h2{font-family:Georgia,"Times New Roman",serif;font-weight:500;font-size:22px;margin:0 0 4px;color:var(--green)}
.sub{font-size:13px;color:var(--muted);margin:0 0 14px}
.caption{margin:12px 0 0;font-size:13px;color:var(--muted)}
.caption code{font-size:12px}
.muted{color:var(--muted);margin:0}
.diagram-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:8px}
.toggle{display:inline-flex;background:var(--mint);border:1px solid var(--line);border-radius:999px;padding:3px;gap:2px}
.toggle button{border:0;background:transparent;color:var(--muted);font-weight:600;font-size:12px;padding:8px 14px;border-radius:999px;cursor:pointer}
.toggle button.on{background:var(--green);color:#fff}
.stack{display:none}
.stack section{background:var(--mint2);border-radius:12px;padding:12px;font-size:12px;color:var(--muted);font-weight:600}
.stack .val{display:block;font:600 16px/1.6 Menlo,monospace;color:var(--ink)}
.stack section.dst-bad{background:var(--coral-soft);color:#a33b2a}
.stack section.dst-good{background:var(--mint);color:var(--green)}
.stack .flow{font-size:18px;text-align:center;color:var(--muted)}
.diagram svg{display:block;width:100%;height:auto}
.diagram .layer-after{display:none}
.diagram.after .layer-after{display:block}
.diagram.after .layer-before{display:none}
.diagram text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
.diagram .hdr{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;fill:#5b7268}
.diagram .lbl{font-size:11px;font-weight:600;fill:#5b7268}
.diagram .val{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:17px;font-weight:600;fill:#10231b}
.diagram .src rect{fill:#f4fbf7;stroke:#cfe8dc;stroke-width:1.5}
.diagram .dst-bad rect{fill:#fff3f0;stroke:#f2a294;stroke-width:1.5}
.diagram .dst-good rect{fill:#eef9f2;stroke:#a9dec0;stroke-width:1.5}
.diagram .edge-bad{fill:none;stroke:#e8654f;stroke-width:2.5}
.diagram .edge-good{fill:none;stroke:#1e8e5a;stroke-width:2.5}
.diagram .dot-bad{fill:#e8654f}
.diagram .dot-good{fill:#1e8e5a}
.diagram .badge-txt-bad{font-size:11px;font-weight:700;fill:#b44735}
.diagram .badge-txt-good{font-size:11px;font-weight:700;fill:#146c44}
.nodata{background:var(--mint2);border:1px dashed var(--line);border-radius:12px;padding:16px;font-size:13px;color:var(--muted)}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-bottom:18px}
.grid2 .card{min-width:0;margin-bottom:0}
.toolbar{display:flex;align-items:center;gap:8px;margin-bottom:12px;font-size:12px;color:var(--muted);font-weight:600}
.toolbar select{border:1px solid var(--line);border-radius:8px;background:#fff;color:var(--ink);padding:6px 8px;font-size:13px}
.tabbar{display:flex;gap:6px;border-bottom:1px solid var(--line);margin-bottom:14px}
.tab{border:0;background:transparent;padding:10px 14px;font-weight:600;font-size:14px;color:var(--muted);border-bottom:2px solid transparent;margin-bottom:-1px;cursor:pointer}
.tab.on{color:var(--green);border-bottom-color:var(--green)}
.tab .count{display:inline-block;margin-left:4px;padding:1px 7px;border-radius:999px;background:var(--mint);font-size:11px;color:var(--green)}
h3{font-size:14px;margin-bottom:0}h3+p{margin-top:4px}td.mono{min-width:105px;white-space:pre-wrap}.table-wrap{max-height:410px;overflow:auto;border:1px solid var(--line);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:13px}
th{background:var(--mint2);text-align:left;padding:10px 12px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:9px 12px;border-top:1px solid #edf4f0;vertical-align:top;word-break:break-word}
tbody tr:first-child td{border-top:0}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--mint2);border-radius:4px;padding:1px 5px;font-size:12px;color:var(--green)}
.empty{color:var(--muted);text-align:center;padding:16px}
.review-list{margin:0;padding-left:20px}
.review-list li{margin:4px 0}
.shift-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.shift-grid>div{background:var(--mint2);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.shift-grid .k{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:600}
.shift-grid .v{display:block;font-family:Georgia,"Times New Roman",serif;font-size:22px;color:var(--green);margin-top:4px}
@media (max-width:720px){.grid2{grid-template-columns:1fr}}
@media (max-width:600px){body{padding:18px 14px 36px}.stat{padding:14px 9px}.stat .value{font-size:28px}.stat .label{font-size:10px}.diagram svg{display:none}.diagram .stack{display:block}.shift-grid{grid-template-columns:1fr}.top{flex-wrap:wrap}.card{padding:16px}}
`;

const CLIENT = `
(function(){
  function all(sel){return Array.prototype.slice.call(document.querySelectorAll(sel));}
  var d=document.getElementById('diagram');
  var modeBtns=all('[data-mode]');
  modeBtns.forEach(function(b){
    b.addEventListener('click',function(){
      var m=b.getAttribute('data-mode');
      if(d) d.className='diagram '+m;
      modeBtns.forEach(function(x){var on=x===b; x.classList.toggle('on',on); x.setAttribute('aria-pressed',String(on));});
    });
  });
  var tabs=all('[data-tab]');
  tabs.forEach(function(t){
    t.addEventListener('click',function(){
      var name=t.getAttribute('data-tab');
      tabs.forEach(function(x){var on=x===t; x.classList.toggle('on',on); x.setAttribute('aria-selected',String(on));});
      all('[data-panel]').forEach(function(p){p.hidden=p.getAttribute('data-panel')!==name;});
    });
  });
  var filter=document.getElementById('field-filter');
  if(filter){
    filter.addEventListener('change',function(){
      var v=filter.value, rows=all('#findings-table tbody tr[data-field]'), shown=0;
      rows.forEach(function(r){var ok=v==='*'||r.getAttribute('data-field')===v; r.hidden=!ok; if(ok) shown++;});
      var empty=document.getElementById('findings-empty');
      if(empty) empty.hidden=shown>0;
    });
  }
  var dl=document.getElementById('download-json');
  if(dl){
    dl.addEventListener('click',function(){
      var raw=document.getElementById('report-data').textContent;
      var blob=new Blob([raw],{type:'application/json'});
      var url=URL.createObjectURL(blob);
      var a=document.createElement('a');
      a.href=url; a.download=dl.getAttribute('data-filename')||'roundtrip-report.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){URL.revokeObjectURL(url);},1000);
    });
  }
})();
`;

export function render(report, events) {
  const r = report && typeof report === "object" ? report : {};
  const before = r.before && typeof r.before === "object" ? r.before : {};
  const after = r.after && typeof r.after === "object" ? r.after : {};
  const findings = Array.isArray(r.findings) ? r.findings : [];
  const remaining = Array.isArray(r.remaining) ? r.remaining : [];
  const control = Array.isArray(r.control) ? r.control : [];
  const log = Array.isArray(events) ? events : [];
  const gate = r.gate && typeof r.gate === "object" ? r.gate.status : r.gate;
  const pair = remaining.length ? null : findPair(findings);
  const runId = str(r.runId) || "report";
  const sanitized = runId.replace(/[^A-Za-z0-9._-]+/g, "-");
  let start = 0;
  let end = sanitized.length;
  while (start < end && sanitized[start] === "-") start++;
  while (end > start && sanitized[end - 1] === "-") end--;
  const safeId = sanitized.slice(start, end) || "report";
  const ordersTested = before.orders ?? after.orders;
  const started = r.startedAt
    ? `Started ${fmtTime(r.startedAt)}`
    : "Start time not recorded";
  const ended = r.endedAt ? `Ended ${fmtTime(r.endedAt)}` : "";

  const diagramSection = pair
    ? `<section class="card">
        <div class="diagram-head"><h2>Order ID collision</h2>
          <div class="toggle" role="group" aria-label="Export state">
            <button type="button" class="on" data-mode="before" aria-pressed="true">Before</button>
            <button type="button" data-mode="after" aria-pressed="false">After</button>
          </div>
        </div>
        <p class="sub">Compare the same two orders before and after the repair.</p>
        <div class="diagram before" id="diagram">${svgDiagram(pair)}${compactDiagram(pair)}</div>
        <p class="caption">CSV rows <b>${esc(show(pair.rows[0].row))}</b> and <b>${esc(show(pair.rows[1].row))}</b> carry distinct original <code>order_id</code> values (<code>${esc(show(pair.rows[0].expected))}</code> and <code>${esc(show(pair.rows[1].expected))}</code>) that collapse to the same XLSX value (<code>${esc(show(pair.actual))}</code>) before repair.</p>
      </section>`
    : `<section class="card">
        <h2>Order ID collision</h2>
        <p class="sub">No verified repair to display.</p>
        <div class="nodata">Review the individual findings below.</div>
      </section>`;

  const fields = [
    ...new Set(
      findings
        .map((f) => (f && f.field != null ? str(f.field) : ""))
        .filter(Boolean),
    ),
  ];
  const filterBar = fields.length
    ? `<div class="toolbar"><label for="field-filter">Field</label><select id="field-filter"><option value="*">All fields</option>${fields.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("")}</select></div>`
    : "";
  const findingsHtml = findingTable(findings, {
    id: "findings-table",
    filterable: Boolean(filterBar),
    emptyText: "No findings recorded for this run.",
  });

  const review = r.review;
  let reviewHtml = '<p class="muted">No review summary recorded.</p>';
  if (typeof review === "string") reviewHtml = `<p>${esc(review)}</p>`;
  else if (review && Array.isArray(review.notes)) {
    reviewHtml = review.notes.length
      ? `<ul class="review-list">${review.notes.map((n) => `<li>${esc(show(n))}</li>`).join("")}</ul>`
      : '<p class="muted">No review notes.</p>';
  } else if (review != null) reviewHtml = `<p>${esc(str(review))}</p>`;

  const shift =
    r.shift && typeof r.shift === "object" && !Array.isArray(r.shift)
      ? r.shift
      : null;
  const shiftSection = shift
    ? `<section class="card">
        <h2>Shift totals</h2>
        <p class="sub">Synthetic batches lost ${esc(num(shift.losses))} distinct IDs in the baseline. The repaired export had ${esc(num(shift.remaining))} discrepancies. The log shows up to 350 recent events.</p>
        <div class="shift-grid">
          <div><span class="k">Orders swept</span><span class="v">${esc(num(shift.orders))}</span></div>
          <div><span class="k">Batches</span><span class="v">${esc(num(shift.batches))}</span></div>
          <div><span class="k">Elapsed</span><span class="v">${esc(fmtDuration(shift.elapsedMs))}</span></div>
        </div>
      </section>`
    : "";

  const embedded = JSON.stringify(r, null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(`RoundTrip morning report — ${runId}`)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div class="brand">${ARROWS}<span>RoundTrip</span></div>
    <button type="button" class="dl" id="download-json" data-filename="${esc(`roundtrip-${safeId}.json`)}">Download JSON</button>
  </header>
  <main>
    <h1>Morning report</h1>
    <div class="meta">
      <span class="ts">${esc(started)}${ended ? ` · ${esc(ended)}` : ""}</span>
      <span class="badge">${esc(r.source)} · ${esc(runtimeLabel(r, show(r.mode)))}</span>
      <span class="badge ${tone(gate)}">SonarQube · ${esc(show(gate))}</span>
      <span class="badge ${tone(r.verdict)}">Result · ${esc(show(r.verdict).replaceAll("_", " "))}</span>
    </div>
    <section class="stats" aria-label="Run statistics">
      <div class="stat"><div class="value">${esc(num(ordersTested))}</div><div class="label">Input orders</div></div>
      <div class="stat"><div class="value">${esc(num(before.distinctIds))}</div><div class="label">Unique IDs before</div></div>
      <div class="stat"><div class="value">${esc(num(after.distinctIds))}</div><div class="label">Unique IDs after</div></div>
    </section>
    ${diagramSection}
    ${shiftSection}
    <div class="grid2">
      <section class="card">
        <h2>All-text export rejected</h2>
        <p class="sub">${control.length ? `${control.length} finding${control.length === 1 ? "" : "s"} · amounts must remain numeric.` : "No findings recorded for the all-text control export."}</p>
        ${control.length ? findingTable(control, { emptyText: "No control findings." }) : '<p class="muted">No control findings.</p>'}
      </section>
      <section class="card">
        <h2>Proposed repair</h2>
        <p class="sub">Column types applied to the original CSV</p>
        <div class="table-wrap"><table><thead><tr><th>Column</th><th>Store as</th></tr></thead><tbody>${Object.entries(
          r.policy ?? {},
        )
          .map(
            ([key, val]) =>
              `<tr><td class="mono">${esc(key)}</td><td>${esc(val)}</td></tr>`,
          )
          .join("")}</tbody></table></div>
        <h2 style="margin-top:22px">Remaining issues</h2>
        <p class="sub">${remaining.length ? `${remaining.length} finding${remaining.length === 1 ? "" : "s"} remain after the repaired export.` : "No remaining issues after the repaired export."}</p>
        ${remaining.length ? findingTable(remaining, { emptyText: "No remaining issues." }) : ""}
      </section>
    </div>
    <section class="card">
      <div class="diagram-head"><h2>Review summary</h2><span class="badge ${tone(r.verdict)}">Result · ${esc(show(r.verdict).replaceAll("_", " "))}</span></div>
      <h3>Scout suggestion</h3><p>${esc(
        r.diagnosis?.notes?.join(" ") ??
          String(r.diagnosis ?? "")
            .replaceAll("**", "")
            .replaceAll("`", ""),
      )}</p>
      <h3>Next step · ${esc(r.reviewerAction ?? "Manual review")}</h3>
      ${reviewHtml}
      <p class="sub">Run ${esc(runId)} · ${esc(r.revision || "Local build")} · No merge performed</p>
    </section>
    <section class="card">
      <div class="tabbar" role="tablist" aria-label="Report details">
        <button type="button" class="tab on" role="tab" aria-selected="true" data-tab="findings">Findings <span class="count">${findings.length}</span></button>
        <button type="button" class="tab" role="tab" aria-selected="false" data-tab="log">Run log <span class="count">${log.length}</span></button>
      </div>
      <div data-panel="findings">
        ${filterBar}
        ${findingsHtml}
      </div>
      <div data-panel="log" hidden>
        ${logTable(log)}
      </div>
    </section>
  </main>
</div>
<script type="application/json" id="report-data">${embedded}</script>
<script>${CLIENT}</script>
</body>
</html>`;
}
