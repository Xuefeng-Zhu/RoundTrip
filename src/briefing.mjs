import { reviewLabel, runtimeLabel } from "./review.mjs";
// Morning report handover for data engineers. Every dynamic value is escaped.
const ESC = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const has = (v) => v != null && v !== "";
const num = (v) => typeof v === "number" && Number.isFinite(v);
const int = (v) => (num(v) ? v.toLocaleString("en-US") : null);
const count = (v) => int(v) ?? "Not recorded";
const WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];
const word = (n) =>
  Number.isInteger(n) && n >= 0 && n < WORDS.length
    ? WORDS[n]
    : (int(n) ?? "no");
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const pad = (n) => String(n).padStart(2, "0");
const list = (xs) =>
  xs.length < 2
    ? xs.join("")
    : xs.length === 2
      ? xs.join(" and ")
      : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

function clock(iso, secs = false) {
  const d = new Date(typeof iso === "string" && iso ? iso : Number.NaN);
  if (Number.isNaN(d.getTime())) return null;
  const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return secs ? `${hm}:${pad(d.getUTCSeconds())}` : hm;
}
function dateText(iso) {
  const d = new Date(typeof iso === "string" && iso ? iso : Number.NaN);
  return Number.isNaN(d.getTime())
    ? null
    : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
function elapsed(ms) {
  if (!num(ms) || ms < 0) return null;
  const m = Math.floor(ms / 60000);
  if (ms < 60000) return (ms / 1000).toFixed(1) + "s";
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
function verified(p) {
  const b = obj(p.before),
    a = obj(p.after);
  return (
    Array.isArray(a.findings) &&
    a.findings.length === 0 &&
    num(b.orders) &&
    a.orders === b.orders &&
    (!num(a.distinctIds) || a.distinctIds === b.orders)
  );
}

function lead(pipelines, shift) {
  const orders = shift.orders > 0 ? int(shift.orders) : null;
  if (!pipelines.length || !orders || !num(shift.remaining))
    return "The run has incomplete results. Check the original exports before applying a change.";
  if (shift.remaining > 0)
    return `The verifier found ${int(shift.remaining)} discrepancies after repair. Review the affected exports before proceeding.`;
  if (!pipelines.every(verified))
    return "The sweep found no discrepancies after repair. Some sample exports still need verification.";
  const where =
    pipelines.length === 1
      ? "The repaired export"
      : `All ${word(pipelines.length)} repaired exports`;
  return `${where} matched the source on ${orders} generated orders.`;
}

function lostNotes(p) {
  const findings = arr(p?.before?.findings);
  return ["NA", "NULL"].every((token) =>
    findings.some(
      (f) => f?.field === "note" && f.expected === token && f.actual === null,
    ),
  );
}
function decisionMarkup(r, pipelines) {
  const hold =
    r.verdict === "blocked" ||
    r.reviewerAction === "CHECK_SONAR" ||
    r.shift?.remaining > 0;
  const policy = obj(r.policy);
  if (hold) {
    const title =
      r.reviewerAction === "CHECK_SONAR"
        ? "Check Sonar before proceeding"
        : "Hold the export";
    const notes = arr(r.review?.notes).filter(has).map(esc).join(" ");
    return `<section class="decision"><h2>${title}</h2><p>${notes || "Review the failed checks before using these files."}</p></section>`;
  }
  if (
    policy.note === "text" &&
    pipelines.some((p) => p.id === "pandas" && lostNotes(p))
  ) {
    return `<section class="decision"><h2>Should “NA” and “NULL” stay in the notes?</h2><p>Pandas treated both as missing. The proposed rule keeps them as written. Please confirm before applying it.</p></section>`;
  }
  const rules = Object.entries(policy).map(
    ([k, v]) => esc(k) + " as " + esc(v),
  );
  return `<section class="decision"><h2>Review the column types</h2><p>${rules.length ? "Please confirm the proposed types before use. " + list(rules) + "." : "No column policy was recorded."}</p></section>`;
}

function collisionPair(p) {
  const groups = new Map();
  for (const f of arr(obj(p.before).findings)) {
    if (
      !f ||
      f.field !== "order_id" ||
      !has(f.expected) ||
      f.actual == null ||
      String(f.expected) === String(f.actual) ||
      !num(f.row)
    )
      continue;
    const key = String(f.actual);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.row - b.row);
    for (let i = 1; i < sorted.length; i++)
      if (
        sorted[i].row - sorted[i - 1].row === 1 &&
        String(sorted[i].expected) !== String(sorted[i - 1].expected)
      )
        return [sorted[i - 1], sorted[i]];
  }
  return null;
}
function examples(p) {
  const findings = arr(p.before?.findings).filter(Boolean);
  if (!findings.length) return [];
  if (p.id === "exceljs") return collisionPair(p) ?? [findings[0]];
  if (p.id === "json")
    return [findings.find((f) => f.field === "order_id") ?? findings[0]];
  if (p.id === "pandas") {
    const zip = findings.find((f) => f.field === "zip");
    const notes = ["NA", "NULL"].map((token) =>
      findings.find(
        (f) => f.field === "note" && f.expected === token && f.actual === null,
      ),
    );
    const selected = [zip, ...notes].filter(Boolean);
    if (selected.length) return selected;
  }
  return [findings[0]];
}
function valueCell(value, field, compare) {
  if (value === null || value === undefined) return `<em>missing</em>`;
  const text = String(value);
  if (field === "order_id" && compare != null) {
    const other = String(compare);
    let i = 0;
    while (i < text.length && i < other.length && text[i] === other[i]) i++;
    if (i < text.length || i < other.length)
      return `<code>${esc(text.slice(0, i))}<mark>${esc(text.slice(i))}</mark></code>`;
  }
  return `<code>${esc(text)}</code>`;
}
function sampleSummary(pipelines) {
  const measured = pipelines.filter((p) => Array.isArray(p.before?.findings));
  if (!measured.length) return "Sample results not recorded.";
  const collisions = measured.filter(
    (p) =>
      num(p.before.orders) &&
      num(p.before.distinctIds) &&
      p.before.distinctIds < p.before.orders &&
      p.before.findings.some((f) => f?.code === "DUPLICATE_ORDER_ID"),
  );
  const first = collisions[0]?.before;
  const matching = collisions.filter(
    (p) =>
      p.before.orders === first.orders &&
      p.before.distinctIds === first.distinctIds,
  );
  const msg = [];
  if (first)
    msg.push(
      `${list(matching.map((p) => p.label ?? p.id))} reduced ${int(first.orders)} distinct IDs to ${int(first.distinctIds)}.`,
    );
  else if (measured.every((p) => !p.before.findings.length))
    msg.push("No discrepancies appeared in the measured baseline.");
  if (measured.length < pipelines.length)
    msg.push("Some sample results are missing.");
  if (!pipelines.every(verified)) msg.push("Some repairs remain unverified.");
  else if (first) msg.push("Reading IDs as text preserved every digit.");
  else msg.push("The repaired sample matched the source.");
  return msg.join(" ");
}
function sampleTable(pipelines) {
  const rows = pipelines.flatMap((p) => examples(p).map((f) => ({ p, f })));
  if (!rows.length) return "";
  const head = `<thead><tr><th>Pipeline</th><th>CSV row</th><th>Source</th><th>First export</th><th>After repair</th></tr></thead>`;
  const body = rows
    .map(({ p, f }) => {
      const label = p.label ?? p.id ?? "Unnamed pipeline",
        field = f.field ?? "value";
      const row = has(f.row) ? esc(f.row) : `<em>missing</em>`;
      const after = verified(p)
        ? valueCell(f.expected, field, null)
        : "Not verified";
      return `<tr><th scope="row">${esc(label)} · ${esc(field)}</th><td data-label="CSV row">${row}</td><td data-label="Source">${valueCell(f.expected, field, f.actual)}</td><td data-label="First export">${valueCell(f.actual, field, f.expected)}</td><td data-label="After repair">${after}</td></tr>`;
    })
    .join("");
  return `<table class="sample">${head}<tbody>${body}</tbody></table>`;
}
function amountNote(pipelines) {
  const failed = pipelines.some((p) =>
    arr(p.control).some(
      (f) => f?.code === "TYPE_MISMATCH" && f.field === "amount",
    ),
  );
  return failed
    ? '<p class="note">Reading every column as text broke the amount checks. Keep amounts numeric so totals still work.</p>'
    : "";
}
function windowLine(shift, r) {
  const start = clock(shift.startedAt ?? r.startedAt, true),
    end = clock(shift.endedAt ?? r.endedAt, true);
  const win =
    start && end
      ? `${start}–${end} UTC`
      : start || end
        ? `${start ?? end} UTC`
        : "time window not recorded";
  const bat = num(shift.batches)
    ? `${int(shift.batches)} ${shift.batches === 1 ? "batch" : "batches"}`
    : "batches not recorded";
  return `Run ${win} · ${elapsed(shift.elapsedMs) ?? "elapsed not recorded"} elapsed · ${bat}.`;
}
function totalsTable(r, pipelines) {
  const per = obj(obj(r.shift).perAdapter),
    seen = new Set(),
    rows = [];
  for (const p of pipelines) {
    const id = String(p.id ?? p.label ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    rows.push({ label: p.label ?? p.id ?? "Unnamed pipeline", data: per[id] });
  }
  for (const [id, data] of Object.entries(per))
    if (!seen.has(id)) rows.push({ label: id, data });
  if (!rows.length)
    return `<p class="missing">No per-pipeline totals were recorded.</p>`;
  const head = `<thead><tr><th>Pipeline</th><th>Baseline findings</th><th>Lost IDs</th><th>Remaining after repair</th></tr></thead>`;
  const body = rows
    .map(({ label, data }) => {
      const d = obj(data);
      return `<tr><th scope="row">${esc(label)}</th><td data-label="Baseline findings">${esc(count(d.baselineFindings))}</td><td data-label="Lost IDs">${esc(count(d.losses))}</td><td data-label="Remaining after repair">${esc(count(d.remaining))}</td></tr>`;
    })
    .join("");
  return `<table class="totals">${head}<tbody>${body}</tbody></table>`;
}
function hourlySummary(reviews, shift) {
  const elapsedH =
    num(shift.elapsedMs) && shift.elapsedMs >= 0
      ? Math.floor(shift.elapsedMs / 3600000)
      : null;
  const recorded = reviews.length,
    cont = reviews.filter((x) => x.review === "CONTINUE").length,
    flagged = reviews.filter((x) => x.review !== "CONTINUE");
  const covered = new Set(
    reviews
      .filter(
        (x) => Number.isInteger(x.hour) && x.hour > 0 && x.hour <= elapsedH,
      )
      .map((x) => x.hour),
  );
  const missing = elapsedH === null ? 0 : elapsedH - covered.size;
  const parts = [
    recorded
      ? `${cont} of ${recorded} hourly ${recorded === 1 ? "review" : "reviews"} recommended continuing.`
      : "No hourly reviews recorded.",
  ];
  if (missing > 0)
    parts.push(`${missing} of ${elapsedH} expected checks missing.`);
  for (const item of flagged)
    parts.push(`Hour ${item.hour ?? "?"} · ${item.review ?? "unconfirmed"}`);
  return parts.join(" ");
}
function hourlyList(reviews) {
  if (!reviews.length)
    return `<li class="missing">No hourly reviews were recorded.</li>`;
  return reviews
    .map((x) => {
      const t = clock(x.ts, true),
        iso =
          typeof x.ts === "string" && !Number.isNaN(new Date(x.ts).getTime())
            ? x.ts
            : null;
      const time = t
        ? `<time${iso ? ` datetime="${esc(iso)}"` : ""}>${esc(t)} UTC</time>`
        : `<time>time not recorded</time>`;
      const parts = [];
      if (num(x.orders)) parts.push(int(x.orders) + " orders");
      if (num(x.remaining) && x.remaining > 0)
        parts.push(int(x.remaining) + " remaining");
      const label = x.review === "UNCONFIRMED" && reviewLabel(x.reason);
      const detail = label ? " · " + esc(label) : "";
      const retry = x.attempts === 2 ? " · 2 attempts" : "";
      const backup = has(x.backupModel)
        ? " · backup " + esc(x.backupModel)
        : "";
      return `<li>${time}${parts.length ? ` · ${parts.join(" · ")}` : ""} · <strong>${has(x.review) ? esc(x.review) : "Not recorded"}</strong>${detail}${retry}${backup}</li>`;
    })
    .join("");
}
function footerMarkup(r) {
  const gate = obj(r.gate);
  const mode =
    r.mode === "live"
      ? runtimeLabel(r, "live Omega + Tirion")
      : r.mode === "offline"
        ? "offline"
        : has(r.mode)
          ? String(r.mode)
          : "mode not recorded";
  const sonar = has(gate.status) ? `Sonar ${gate.status}` : "Sonar unchecked";
  const commit = r.revision ?? gate.revision;
  const verdict = String(r.verdict ?? "verdict not recorded").replaceAll(
    "_",
    " ",
  );
  const top = [mode, r.source, verdict, r.reviewerAction].filter(has);
  if (has(r.review?.backupModel))
    top.push("Final backup " + r.review.backupModel);
  const bottom = [
    sonar,
    commit && String(commit).slice(0, 12),
    gate.analysisId,
    r.runId,
  ].filter(has);
  return `<footer>${top.map(esc).join(" · ")}<br>${bottom.map(esc).join(" · ")}</footer>`;
}

export function renderBriefing(report) {
  const r = obj(report),
    pipelines = arr(r.pipelines).filter((p) => p && typeof p === "object");
  const shift = obj(r.shift),
    reviews = arr(r.hourlyReviews).filter((x) => x && typeof x === "object");
  const date = dateText(r.startedAt ?? r.endedAt) ?? "date not recorded";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RoundTrip Morning report</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header><strong>RoundTrip</strong> Morning report <time>${esc(date)}</time><button onclick="window.print()">Print</button></header>
<h1>Order export review</h1>
<p class="lead">${esc(lead(pipelines, shift))}</p>
${decisionMarkup(r, pipelines)}
<section>
<h2>What changed in the sample</h2>
<p>${esc(sampleSummary(pipelines))}</p>
${sampleTable(pipelines)}
${amountNote(pipelines)}
</section>
<section>
<h2>Overnight verification</h2>
<p>${esc(windowLine(shift, r))}</p>
${totalsTable(r, pipelines)}
<details><summary>${esc(hourlySummary(reviews, shift))}</summary><ol>${hourlyList(reviews)}</ol></details>
</section>
${footerMarkup(r)}
</main>
</body>
</html>`;
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;color:#1c2228;background:white;font:16px/1.48 "Helvetica Neue",Helvetica,Arial,sans-serif;font-variant-numeric:tabular-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{max-width:960px;margin:0 auto;padding:30px 36px;overflow-wrap:anywhere}
header{display:flex;align-items:center;gap:16px;border-bottom:2px solid #202327;padding-bottom:10px;color:#515760;font-size:14px}
header strong{font-size:18px;letter-spacing:-.65px;color:#202327}
header time{margin-left:auto}
button{padding:0;border:0;background:none;font:inherit;color:#164ca2;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
h1,h2,p{margin:0}
h1{margin:26px 0 6px;font-size:36px;line-height:1.12;font-weight:650;letter-spacing:-1.25px}
p.lead{font:20px/1.42 Georgia,"Times New Roman",serif;max-width:74ch}
h2{font-size:18px;line-height:1.3;letter-spacing:-.35px;font-weight:650;margin-bottom:4px}
section{margin-top:24px}
section p{font-size:15px}
.decision{padding-left:16px;border-left:3px solid #2453aa;margin:20px 0 28px}
.decision h2{color:#184894}
table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.4;margin-top:11px}
th,td{text-align:left;border-bottom:1px solid #dfe2e5;padding:6px 12px 6px 0;font-weight:400;vertical-align:baseline}
thead th{font-size:13px;color:#4e555c;border-color:#818990;font-weight:500;white-space:nowrap}
td:last-child,th:last-child{padding-right:0}
code,footer{font:13px/1.5 "SFMono-Regular",Menlo,Consolas,monospace}
mark{background:#ffecac;color:#322405;font-weight:bold}
td i{font-size:14px;color:#555d66}
.note{margin-top:8px;color:#49515a;font-size:14px}
.totals :is(td,th):not(:first-child){text-align:right}
summary{cursor:pointer;color:#184894;font-size:14px;padding:11px 0 2px}
ol{margin:4px 0 0;padding-left:20px;font-size:14px}
li{padding:2px 0}
footer{margin-top:22px;border-top:1px solid #888f99;padding-top:10px;color:#535b64;font-size:12px;line-height:1.7}
@media screen and (max-width:840px){
main{padding:20px}
header{flex-wrap:wrap;gap:4px 12px}
header time{margin-left:auto}
h1{font-size:30px;margin-top:22px}
p.lead{font-size:18px}
table,tbody,tr,td,th{display:block}
thead{display:none}
tr{border-top:1px solid #aab1b7;padding:7px 0 9px}
td,th{border:none;padding:2px 0}
th{font-weight:600}
td{display:flex;justify-content:space-between;gap:6px;text-align:right}
td:before{content:attr(data-label);color:#535b64;text-align:left;font-size:13px}
code{font-size:12px}
}
@media screen and (max-width:480px){
header time{margin:0;width:76%;font-size:13px}
button{margin-left:auto}
}
@media print{
@page{size:A4;margin:14mm}
main{padding:0}
button{display:none}
h1{font-size:28px;margin-top:18px}
p.lead{font-size:17px}
section,.decision{margin:15px 0}
section p,summary,.note{font-size:13px}
th,td{font-size:12px;padding:4px 5px 4px 0}
code,footer{font-size:10.5px}
thead th{font-size:11px}
details::details-content{display:block;content-visibility:visible}
ol{columns:2;font-size:11px}
li{break-inside:avoid}
}
`;
