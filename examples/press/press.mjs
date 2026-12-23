// The RoundTrip Post — a broadsheet front page for the RoundTrip morning report.
//
// newspaper(html, r) receives the page already passed through edition(html, r)
// (edition.mjs) and the same report. It re-issues that page as a static
// newspaper: masthead, folio bar, headline, three-column lead, the sample table
// with its filter, verification totals, hourly checks, evidence links and
// footer, all restyled. Only the fixed verified synthetic 12-order sample is
// supported: every story fact is asserted against the report first, so any
// other input fails loudly instead of printing a false paper. The sample table
// gains the missing Pandas note row for the empty string (row 12, expected ""
// rather than null), and the filter script's Pandas note mentions it. Rows and
// totals stay complete without JavaScript. The masthead face "Chomsky" and the
// text face "Newsreader" are embedded by print.mjs; Georgia fallbacks
// keep the page honest until then. The press.png placeholder is replaced with the embedded press.svg.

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
const num = (v) => typeof v === "number" && Number.isFinite(v);
const int = (n) => (num(n) ? n.toLocaleString("en-US") : "");
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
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

function fail(what) {
  throw new Error("The RoundTrip Post: expected " + what + ".");
}
const A = (cond, what) => {
  if (!cond) fail(what);
  return true;
};
const grab = (html, re, what) => {
  const m = html.match(re);
  if (!m) fail("could not extract " + what + " from the edition markup");
  return m[0];
};

export function newspaper(html, r) {
  if (typeof html !== "string") fail("a string of edition markup");
  const rep = obj(r);
  const pipelines = arr(rep.pipelines).filter(
    (p) => p && typeof p === "object",
  );
  const by = new Map(pipelines.map((p) => [p.id, p]));

  // Fail-loud story facts, checked against the report before any layout.
  A(
    pipelines.length === 3 &&
      ["exceljs", "json", "pandas"].every((id) => by.has(id)),
    "exactly the ExcelJS, JSON and Pandas pipelines",
  );
  for (const p of pipelines) {
    const b = obj(p.before),
      a = obj(p.after);
    A(p.id && p.label, "a labelled pipeline " + p.id);
    A(b.orders === 12 && a.orders === 12, "12 sample orders for " + p.id);
    A(
      arr(a.findings).length === 0 && a.distinctIds === 12,
      "a clean repaired sample for " + p.id,
    );
    A(
      arr(p.control).filter(
        (f) => f.field === "amount" && f.code === "TYPE_MISMATCH",
      ).length === 12 && a.amountsNumeric === true,
      "text-amount control findings for " + p.id,
    );
  }
  const id680 = Number("123456789012345680");
  const exF = arr(obj(by.get("exceljs").before).findings);
  const jsF = arr(obj(by.get("json").before).findings);
  A(
    obj(by.get("exceljs").before).distinctIds === 2 &&
      obj(by.get("json").before).distinctIds === 2,
    "both first exports collapsing 12 IDs to 2",
  );
  A(
    exF.some(
      (f) =>
        f.row === 2 &&
        f.field === "order_id" &&
        f.expected === "123456789012345678" &&
        f.actual === id680,
    ) &&
      exF.some(
        (f) =>
          f.row === 3 &&
          f.field === "order_id" &&
          f.expected === "123456789012345679" &&
          f.actual === id680,
      ),
    "orders …678 and …679 exported as 123456789012345680",
  );
  A(
    jsF.some(
      (f) =>
        f.row === 3 &&
        f.field === "order_id" &&
        f.expected === "123456789012345679" &&
        f.actual === id680,
    ) &&
      jsF.some(
        (f) =>
          f.row === 2 &&
          f.field === "order_id" &&
          f.expected === "123456789012345678" &&
          f.actual === id680,
      ),
    "JSON parsing rounding …678 to 123456789012345680",
  );
  const pd = by.get("pandas");
  const pdF = arr(obj(pd.before).findings);
  A(
    pdF.some(
      (f) =>
        f.row === 2 &&
        f.field === "zip" &&
        f.expected === "00501" &&
        f.actual === 501,
    ),
    "ZIP 00501 read as 501",
  );
  const noteF = (v) =>
    pdF.find(
      (f) => f.field === "note" && f.expected === v && f.actual === null,
    );
  const na = noteF("NA"),
    blank = noteF(""),
    nul = noteF("NULL");
  A(na && na.row === 8, "the NA note on row 8 turned missing");
  A(
    blank && blank.row === 12 && typeof blank.expected === "string",
    "the empty-string note on row 12 turned missing",
  );
  A(nul && nul.row === 13, "the NULL note on row 13 turned missing");
  const policy = obj(rep.policy);
  A(
    policy.order_id === "text" &&
      policy.zip === "text" &&
      policy.amount === "decimal" &&
      policy.note === "text",
    "the exact column policy (ids, ZIP and notes text; amounts decimal)",
  );
  A(
    rep.verdict === "blocked" &&
      rep.reviewerAction === "UNCONFIRMED" &&
      rep.runId === "run-mxz3acjg-c835906f" &&
      rep.revision === "1d40d65f627120b076abdda2c01d087afe3f5ee4",
    "the recorded blocked decision from the December 23 edition",
  );
  const gate = obj(rep.gate),
    rev = rep.revision;
  A(
    typeof rev === "string" &&
      /^[0-9a-f]{40}$/.test(rev) &&
      gate.revision === rev &&
      gate.status === "OK",
    "Sonar gate OK at the 40-hex revision",
  );
  const shift = obj(rep.shift);
  A(
    num(shift.orders) &&
      shift.orders > 0 &&
      shift.remaining === 0 &&
      num(shift.batches),
    "a complete shift with zero remaining discrepancies",
  );
  const reviews = arr(rep.hourlyReviews).filter(
    (x) => x && typeof x === "object",
  );
  const noReason = (x) => x.reason == null || x.reason === "";
  A(
    reviews.length === 6 &&
      reviews[1].orders === 5508608 &&
      reviews.map((x) => x.reason ?? "").join("/") ===
        "/inconsistency///unavailable/unavailable" &&
      reviews.every(
        (x, i) =>
          x.hour === i + 1 &&
          x.remaining === 0 &&
          ((x.review === "CONTINUE" && noReason(x)) ||
            (x.review === "UNCONFIRMED" &&
              ["inconsistency", "unavailable"].includes(x.reason))),
      ),
    "six hourly checks with a conflict at hour 2 and no reviewer at hours 5 and 6",
  );
  A(
    rep.mode === "live" &&
      rep.source === "synthetic CSV" &&
      rep.status === "complete",
    "complete live synthetic run",
  );
  const end = new Date(shift.endedAt ?? rep.endedAt);
  A(!Number.isNaN(end.getTime()), "a parseable shift end time");

  // Reusable markup, extracted from the edition output.
  const lead = grab(html, /<p class="lead">[\s\S]*?<\/p>/, "the lead sentence");
  const sampleHead = grab(
    html,
    /<div class="sample-head">[\s\S]*?<\/div>/,
    "the sample heading with the disabled filter",
  );
  const table = grab(
    html,
    /<table class="sample"[^>]*>[\s\S]*?<\/table>/,
    "the sample table",
  );
  const totals = grab(
    html,
    /<table class="totals">[\s\S]*?<\/table>/,
    "the totals table",
  );
  let cursor = 0;
  const details = grab(
    html,
    /<details>[\s\S]*?<\/details>/,
    "the hourly checks",
  )
    .replace(
      /<summary>.*?<\/summary>/,
      "<summary>View all six hourly reviews · 3 continue, 3 unconfirmed</summary>",
    )
    .replace(/<strong>([A-Z]+)<\/strong>/g, (match, action) => {
      const review = reviews[cursor++];
      A(review.review === action, "identical decisions in both sources");
      if (!review.reason) return match;
      return (
        match +
        (review.reason === "inconsistency"
          ? " · conflicting advice"
          : " · reviewer unavailable")
      );
    });
  A(cursor === 6, "all six review records");
  const links = grab(
    html,
    /<nav class="links"[\s\S]*?<\/nav>/,
    "the evidence links",
  );
  const footer = grab(html, /<footer>[\s\S]*?<\/footer>/, "the footer");
  const runLine = grab(
    html,
    /<p>(?:Run |\d{4}-\d{2}-\d{2} )[^<]*UTC [^<]*batches[.]<\/p>/,
    "the run window line",
  );
  const printBtn = grab(
    html,
    /<button onclick="window\.print\(\)">Print<\/button>/,
    "the print control",
  );
  const status = grab(
    html,
    /<p class="filter-status"[^>]*><\/p>/,
    "the filter status caption",
  );
  const emptyMsg = grab(
    html,
    /<p class="no-results"[^>]*>[\s\S]*?<\/p>/,
    "the no-results fallback",
  );
  const script = grab(html, /<script>[\s\S]*?<\/script>/, "the filter script");

  // Selector assumptions the filter script relies on.
  A(
    table.includes('id="sample-rows"') &&
      script.includes('document.querySelector("table.sample")') &&
      script.includes('getElementById("pipeline-filter")') &&
      script.includes('querySelector(".sample-head + p + p.note")'),
    "the filter script's selectors to hold in the edition markup",
  );

  // The missing Pandas row: an empty-string note (row 12, "" not null) that
  // also became missing, filed between NA and NULL. Same cells and labels as
  // the sibling rows; data-pipeline keeps it filterable.
  const blankCell = "<i>empty string</i>";
  const blankRow =
    `<tr data-pipeline="pandas"><th scope="row">${esc(pd.label)} · note</th>` +
    `<td data-label="CSV row">${esc(blank.row)}</td>` +
    `<td data-label="Source">${blankCell}</td>` +
    `<td data-label="First export"><em>missing</em></td>` +
    `<td data-label="After repair">${blankCell}</td></tr>`;
  const trs = table.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? [];
  const naTr = trs.find(
    (t) =>
      t.includes('data-pipeline="pandas"') && t.includes("<code>NA</code>"),
  );
  const nullTr = trs.find(
    (t) =>
      t.includes('data-pipeline="pandas"') && t.includes("<code>NULL</code>"),
  );
  if (!naTr || !nullTr) fail("the NA and NULL note rows in the sample table");
  A(
    table.indexOf(naTr) < table.indexOf(nullTr),
    "the NA row to precede the NULL row",
  );
  const at = table.indexOf(naTr) + naTr.length;
  const sample = table.slice(0, at) + blankRow + table.slice(at);

  // Update the script's Pandas note for the blank row it can now show.
  const OLD_NOTE =
    "The ZIP code lost its first two zeros. Both note values became missing.";
  const NEW_NOTE =
    "The ZIP code lost its first two zeros. NA, an empty note and NULL all became missing.";
  const patched = script.replace(OLD_NOTE, NEW_NOTE);
  if (patched === script) fail("the filter script's Pandas note sentence");

  // Newspaper furniture.
  const short = String(rev).slice(0, 7);
  const fullDate = `${WEEKDAYS[end.getUTCDay()]}, ${end.getUTCDate()} ${
    MONTHS[end.getUTCMonth()]
  } ${end.getUTCFullYear()}`;
  const story = `
<p>Two orders went into a spreadsheet with IDs ending in 678 and 679. Both came back ending in 680. The file opened normally.</p>
<p>ExcelJS rounded the 18-digit IDs when it read them as numbers. JavaScript did the same when parsing JSON. In each export, just two distinct IDs survived out of twelve.</p>
<p>Reading every column as text saved the IDs but broke all twelve amount checks. Keeping amounts numeric and treating IDs, ZIP codes and notes as text fixed the sample.</p>`;
  const noteLi = (f, shown) =>
    `<li><span class="where">Row ${esc(f.row)}</span><b>${esc(shown)}</b><em>missing</em></li>`;
  const owner = `
<p class="kicker">For the data owner</p>
<h3>Does “NA” mean blank?</h3>
<p>Pandas read three different entries in the notes column as the same missing value.</p>
<ul class="note-examples">${noteLi(na, "NA")}${noteLi(blank, "empty")}${noteLi(nul, "NULL")}</ul>
<p><strong>Before adopting the rule,</strong> confirm whether “NA” and “NULL” should count as blank. The tested export kept both labels as written.</p>`;
  const figure = `<figure class="press">
<img src="press.png" alt="Two order numbers ending in 678 and 679 pass through a printing press and both emerge ending in 680.">
<figcaption>The last three digits of the first two order IDs, before and after rounding.</figcaption>
</figure>`;
  const inconsistent = reviews.filter(
    (x) => x.review === "UNCONFIRMED" && x.reason === "inconsistency",
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Export blocked · The RoundTrip Post — ${esc(fullDate)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<div class="mast">
<div class="ear ear-l"><span class="ear-tag">Night Shift</span><span class="ear-sub">Order export review</span></div>
<h1 class="masthead">The RoundTrip Post</h1>
<div class="ear ear-r"><span class="ear-tag">Morning Edition</span><span class="ear-sub doings">${printBtn} · <a href="morning.pdf">PDF</a></span></div>
</div>
<div class="folio"><span>Edition ${esc(short)}</span><span class="folio-date">${esc(fullDate)} UTC</span><span class="folio-desk">Data &amp; Technology</span></div>
<p class="hold">Export blocked</p>
<h2 class="headline">Two orders, one number</h2>
${lead.replace("generated orders", "synthetic orders")}
<p class="instruction"><strong>Hold the export.</strong> The final review was unconfirmed. Check the proposed column types and all three outputs before release.</p>
<div class="lead-grid">
<div class="story">${story}</div>
${figure}
<aside class="owner">${owner}</aside>
</div>
<section class="sheet">
${sampleHead}
<p>Compare the original values with each export.</p>
<p class="note">The red digits show where two different IDs became identical.</p>
${status}
${sample}
${emptyMsg}
<p class="note">The CSV header counts as row 1. One order can have several findings. Lost IDs are counted within each batch.</p>
</section>
<section class="sheet">
<h2 class="bar">Night dispatch</h2>
<p>Tirion proposed the column types. Omega ran the same batches through all three pipelines. Sonar passed revision ${esc(short)}.</p>
${runLine}
${totals}
<p class="review-note"><strong>Why the hold?</strong> At hour 2 the reviewer advised investigation, although all three repaired exports matched the first ${esc(int(inconsistent[0].orders))} orders. The reviewer was unavailable at hours 5 and 6. The final review was unconfirmed. The log does not say whether the reviewer disagreed or was unavailable.</p>
${details}
</section>
<p class="paper-source">Evidence and source code at <a href="https://xuefeng-zhu.github.io/RoundTrip/${esc(short)}/">xuefeng-zhu.github.io/RoundTrip/${esc(short)}/</a></p>
<section class="sheet sources">
<h2 class="bar">Sources</h2>
${links}
</section>
${footer}
</main>
${patched}
</body>
</html>`;
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#f9f5e9;color:#211d15;font:16px/1.5 "Newsreader",Georgia,"Times New Roman",serif;font-variant-numeric:tabular-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.paper-source{display:none}
main{max-width:1160px;margin:0 auto;padding:24px 30px 34px;overflow-wrap:anywhere}
a{color:inherit;text-decoration:underline;text-decoration-color:#b3271a;text-underline-offset:3px}
h1,h2,h3,p,ul,ol,figure{margin:0}
code{font:12.5px/1.45 "SFMono-Regular",Menlo,Consolas,monospace}
button{padding:0;border:0;background:none;font:inherit;color:inherit;cursor:pointer;text-decoration:underline;text-decoration-color:#b3271a;text-underline-offset:3px}
.mast{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:14px;padding:2px 0 10px}
.masthead{font-family:"Chomsky","Newsreader",Georgia,serif;font-weight:400;font-size:clamp(44px,8.6vw,90px);line-height:1;text-align:center;letter-spacing:1px}
.ear{font-size:12px;line-height:1.55;text-align:center}
.ear-l{text-align:left}
.ear-r{text-align:right}
.ear-tag{display:block;font-size:13.5px;font-variant:small-caps;letter-spacing:3px}
.ear-tag:before,.ear-tag:after{content:"\\2726";font-size:8px;vertical-align:2px;color:#b3271a;padding:0 4px}
.ear-sub{display:block;color:#6d6552;font-style:italic}
.folio{display:grid;grid-template-columns:1fr auto 1fr;align-items:baseline;border-top:1px solid #211d15;border-bottom:4px double #211d15;padding:5px 2px 4px;font-size:12px;letter-spacing:1.8px;text-transform:uppercase}
.folio-date{text-align:center;font-weight:700;letter-spacing:2.6px}
.folio-desk{text-align:right;color:#b3271a;font-weight:700}
.hold{color:#a32616;font-size:15px;letter-spacing:.22em;text-transform:uppercase;text-align:center;font-weight:800;margin-top:16px}
.headline{margin:5px 0 8px;font-size:clamp(40px,7vw,70px);line-height:1.02;font-weight:700;letter-spacing:-.022em;text-align:center;font-stretch:condensed}
p.lead{margin:0 auto 4px;text-align:center;font-style:italic;font-size:19px;line-height:1.45}
.instruction{max-width:74ch;text-align:center;margin:0 auto 13px;text-wrap:balance}
.instruction strong,.review-note strong{color:#a32616}
.lead-grid{display:grid;grid-template-columns:1.04fr 1.28fr .92fr;column-gap:22px;border-top:2.5px solid #211d15;padding-top:14px}
.story p{font-size:15.5px;line-height:1.56;margin-bottom:11px;text-align:justify;hyphens:auto}
.story p:first-child::first-letter{float:left;font-size:56px;line-height:.82;padding:5px 9px 0 0;font-weight:700}
.press img{display:block;width:100%;height:auto;object-fit:contain;mix-blend-mode:multiply}
.press figcaption{margin-top:7px;padding-top:5px;border-top:1px solid #cdc3a8;font-size:12px;line-height:1.45;color:#6d6552;font-style:italic}
.owner{border-left:1px solid #211d15;padding-left:20px}
.kicker{margin-bottom:7px;color:#b3271a;font-size:11.5px;font-weight:700;letter-spacing:2.8px;text-transform:uppercase}
.owner h3{margin-bottom:9px;font-size:23px;line-height:1.16;letter-spacing:-.015em}
.owner p{font-size:14.5px;line-height:1.52;margin-bottom:9px}
.note-examples{list-style:none;margin:0 0 11px;padding:0}
.note-examples li{display:grid;grid-template-columns:30% 1fr auto;align-items:baseline;padding:5px 0;border-top:1px solid #cdc3a8;font-size:14px}
.note-examples .where{margin-left:0;color:#6d6552;font-size:12px;font-style:italic}
.sheet{margin-top:26px}
h2.bar{margin:0 0 12px;border-top:3px double #211d15;border-bottom:1px solid #211d15;padding:7px 2px 6px;font-size:14.5px;font-weight:700;letter-spacing:2.6px;text-transform:uppercase}
.sample-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px 16px;flex-wrap:wrap;border-top:3px double #211d15;border-bottom:1px solid #211d15;margin:0 0 12px;padding:7px 2px 6px}
.sample-head h2{font-size:14.5px;font-weight:700;letter-spacing:2.6px;text-transform:uppercase}
.filter{font-size:12px;color:#6d6552;white-space:nowrap}
.filter select{font:inherit;font-size:12.5px;padding:3px 6px;border:1px solid #211d15;border-radius:0;background:#f9f5e9;color:#211d15;max-width:56vw}
.sheet p{font-size:15px;line-height:1.52;margin-bottom:8px}
p.note{font-size:13px;color:#6d6552;font-style:italic}
.filter-status{margin:0 0 4px;font-size:12px;color:#6d6552}
.filter-status:empty{margin:0}
.no-results{margin-top:8px;font-size:14px;color:#6d6552}
@media screen{table.sample tr.filtered{display:none}}
table{border-collapse:collapse;width:100%;margin:10px 0 6px;font-size:13.5px;line-height:1.42}
th,td{text-align:left;vertical-align:top;font-weight:400;border-bottom:1px solid #cdc3a8;padding:6px 10px 6px 0}
thead th{padding-bottom:5px;border-bottom:1.5px solid #211d15;font-size:10.5px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;white-space:nowrap}
th[scope=row]{font-style:italic}
td:last-child,th:last-child{padding-right:0}
.totals td,.totals th:not(:first-child){text-align:right}
mark{background:none;color:#b3271a;font-weight:700}
details{margin-top:8px}
summary{cursor:pointer;padding:4px 0;font-size:14px;font-style:italic}
ol{margin:6px 0 0;padding-left:22px;font-size:13.5px;line-height:1.5}
li{padding:2px 0}
.links{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13px}
footer{margin-top:24px;border-top:1px solid #211d15;padding-top:8px;font-size:11.5px;line-height:1.7;color:#6d6552;letter-spacing:.4px}
@media screen and (max-width:940px){
.lead-grid{grid-template-columns:1fr}
.owner{border-left:0;border-top:1px solid #211d15;padding:16px 0 0;margin-top:16px}
.press{margin:16px 0}
.story p{text-align:left}
}
@media screen and (max-width:720px){
main{padding:18px 16px 26px}
.mast{grid-template-columns:1fr;gap:8px}
.ear-l,.ear-r{text-align:center}
.folio{grid-template-columns:1fr;justify-items:center;gap:2px;text-align:center}
p.lead{font-size:17px}
}
@media screen and (max-width:840px){
table,tbody,tr,td,th{display:block}
thead{display:none}
tr{border-top:1px solid #cdc3a8;padding:6px 0}
td,th{border:none;padding:2px 0}
th[scope=row]{font-style:normal;font-weight:700}
td{display:flex;justify-content:space-between;gap:8px;text-align:right}
td:before{content:attr(data-label);color:#6d6552;text-align:left;font-size:10.5px;letter-spacing:1.2px;text-transform:uppercase}
code{font-size:11.5px}
.sample-head{flex-direction:column;align-items:flex-start;gap:4px}
.filter select{max-width:100%}
}
@media screen{
.story p{font-size:16px;line-height:1.47;text-align:left;hyphens:none}
.owner p{font-size:15.5px;line-height:1.42}
.owner .kicker{font-size:12px}
.press img{margin:0 auto}
.press figcaption{font-size:13px;text-align:center}
.ear-l,.ear-r{text-align:center}
.masthead{font-size:clamp(38px,7.7vw,90px)}
.folio{font-size:11.5px}
.lead-grid{grid-template-columns:1fr 1.38fr .97fr}
.sample-head h2,h2.bar{font-size:14px}
.sheet{margin-top:18px}
.note-examples em::before{content:'→ ';color:#a32616}
}
@media screen and (max-width:1000px){
.lead-grid{grid-template-columns:1fr 1.2fr}
.press{margin:0}
.owner{grid-column:1/-1;border-left:none;border-top:1px solid #393528;padding:15px 0 0;display:grid;grid-template-columns:1fr 1fr;column-gap:24px}
.owner .kicker,.owner h3{grid-column:1}
.owner ul{grid-column:2;grid-row:1/5}
.ear-tag{font-size:12px;letter-spacing:1px}
}
@media screen and (max-width:720px){
.mast{grid-template-columns:1fr 1fr;gap:6px}
.masthead{grid-column:1/-1;grid-row:2;font-size:clamp(32px,11vw,75px);letter-spacing:0}
.ear-l{text-align:left}.ear-r{text-align:right}
.ear-tag{font-size:11px;letter-spacing:.75px}.ear-sub,.ear-r .ear-tag{display:none}.ear-r .doings{display:block;font-size:14px}
.folio{display:flex;justify-content:space-between;letter-spacing:.25px;font-size:10px}
.folio-date{letter-spacing:.35px}.folio-desk{display:none}
.headline{font-size:clamp(35px,8.4vw,52px);text-wrap:balance;margin:16px 0 6px;line-height:1.06}
p.lead{font-size:16px;line-height:1.35;text-wrap:balance}
.lead-grid{display:flex;flex-direction:column}
.press{order:-1;margin:0 auto 16px;max-width:420px}
.press figcaption{font-size:12px}
.owner{display:block;margin:5px 0 0}
.owner h3{font-size:25px}
.story p{font-size:17px}
.owner p,.sheet p{font-size:16px}
.sheet p.note{font-size:14px}
.sample-head h2{letter-spacing:1.4px;line-height:1.35}
.filter select{font-size:16px}
}
@media print{
.paper-source{display:block;font-size:10px;margin-top:6px}
.sources,.sheet .filter-status,.sample-head+p+p.note{display:none!important}
.story p{text-align:left}
.owner{padding-left:10px}
.owner p{margin-bottom:4px}
.note-examples li{padding:2px 0}
.note-examples{margin-bottom:5px}
.lead-grid{grid-template-columns:1fr 1.28fr 1fr}
.ear{text-align:center}

@page{size:A4;margin:9mm 10mm}
body{background:#fff;font-size:12px}
main{max-width:none;padding:0}
.masthead{font-size:46px}
.ear,.ear-tag{font-size:10px}
.ear-tag{letter-spacing:2px}
.folio{font-size:9.5px;padding:3px 0 2px}
.hold{font-size:10px;margin-top:6px}
.instruction{font-size:11px;margin-bottom:6px;max-width:none}
.headline{font-size:30px;margin:2px 0 4px}
p.lead{font-size:13px;margin-bottom:2px}
.lead-grid{padding-top:8px;column-gap:14px}
.story p{font-size:11.5px;line-height:1.39;margin-bottom:6px}
.story p:first-child::first-letter{font-size:32px;padding:3px 6px 0 0}
.owner h3{font-size:15px}
.owner p,.note-examples li{font-size:11px}
.note-examples .where{font-size:9px}
.press img{max-height:54mm}
.press figcaption{font-size:8.5px}
.sample-head,h2.bar{margin-bottom:6px;padding:4px 2px 3px}
.sample-head h2,h2.bar{font-size:11px;letter-spacing:2px}
.sheet{margin-top:12px}
.sheet p,p.note{font-size:10.5px}
table{font-size:11px;margin:5px 0 3px}
th,td{padding:2.5px 6px 2.5px 0}
thead th{font-size:8px}
code{font-size:9px}
summary{display:none}
.sheet p{margin-bottom:4px}
.story p{hyphens:none}
.sheet{margin-top:8px}
footer{line-height:1.3;margin-top:4px;padding-top:4px}
ol{font-size:8.5px;columns:2}
li,tr,.press,.owner,.decision{break-inside:avoid}
footer{font-size:8.5px;margin-top:8px;padding-top:5px}
.links,.filter,.filter-status,.no-results,.doings{display:none!important}
tr.filtered{display:table-row!important}
details::details-content{display:block;content-visibility:visible}
}
`;
