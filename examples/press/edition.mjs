// Progressive enhancement for the RoundTrip morning report.
// edition(html, report) takes the markup returned by renderBriefing(report)
// and returns the same one-page report plus a pipeline filter for the sample
// table, a provenance link row and one short sample note. Without JavaScript
// the page stays the plain report: the control ships disabled, the status
// caption and the no-results fallback stay empty/hidden, and every row
// (sample and totals) stays visible and printable.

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

const REPO = "https://github.com/Xuefeng-Zhu/RoundTrip";
const HEX40 = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SAFE_ID = /^[a-z0-9][a-z0-9-]*$/;

const CSS = `
@media screen and (max-width:480px){header{font-size:13px;justify-content:space-between}header strong{font-size:16px}}
@media screen and (min-width:841px){.links a:last-child{margin-left:auto}}

.links{display:flex;flex-wrap:wrap;gap:4px 16px;margin:14px 0 0;font-size:13px}
.links a{color:#164ca2}
.sample-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px 16px;flex-wrap:wrap}
.filter{font-size:13px;color:#4e555c;white-space:nowrap}
.filter select{font:inherit;font-size:13px;padding:4px 6px;border:1px solid #818990;border-radius:3px;background:#fff;color:inherit;max-width:58vw}
.filter-status{margin:2px 0 0;font-size:12.5px;color:#535b64}
.filter-status:empty{margin:0}
.no-results{margin-top:9px;font-size:14px;color:#49515a}
@media screen{table.sample tr.filtered{display:none}}
@media screen and (max-width:840px){
.sample-head{flex-direction:column;align-items:flex-start;gap:4px;margin-bottom:10px}
.filter select{max-width:100%}
}
@media print{
.links,.filter,.filter-status,.no-results{display:none!important}
}
`;

// Static, self-contained: no eval, no innerHTML, textContent only. The only
// data it reads is the validated pipeline id on each annotated row and the
// option labels already in the markup. Rows are hidden on screen only, so
// printing always shows every row.
const SCRIPT = `<script>
(function () {
  "use strict";
  var table = document.querySelector("table.sample");
  var select = document.getElementById("pipeline-filter");
  var status = document.getElementById("filter-status");
  var empty = document.getElementById("sample-empty");
  if (!table || !select || !status) return;
  var rows = Array.prototype.slice.call(table.tBodies[0].rows);
  var sampleNote = document.querySelector(".sample-head + p + p.note");
  var originalNote = sampleNote ? sampleNote.textContent : "";
  var names = {};
  Array.prototype.slice.call(select.options).forEach(function (o) {
    if (o.value) names[o.value] = o.textContent;
  });
  function apply() {
    var id = select.value;
    var shown = 0;
    rows.forEach(function (tr) {
      var on = !id || tr.getAttribute("data-pipeline") === id;
      tr.classList.toggle("filtered", !on);
      if (on) shown++;
    });
    if (sampleNote) {
      sampleNote.textContent = id === "pandas"
        ? "The ZIP code lost its first two zeros. Both note values became missing."
        : id === "json"
          ? "The JSON number lost precision during parsing. The original digits were still in the source."
          : originalNote;
    }
    if (empty) empty.hidden = shown !== 0;
    if (!id) status.textContent = "";
    else if (shown)
      status.textContent =
        "Showing " + shown + " of " + rows.length + " examples. The totals below cover all pipelines.";
    else status.textContent = "No " + (names[id] || id) + " rows in this sample.";
  }
  select.disabled = false;
  select.addEventListener("change", apply);
  apply();
})();
</script>`;

function getOptions(pipelines) {
  const options = [];
  const seen = new Set();
  for (const p of pipelines) {
    const id = typeof p.id === "string" ? p.id : "";
    const label = p.label ?? p.id;
    if (!id || !SAFE_ID.test(id) || !has(label) || seen.has(id)) continue;
    seen.add(id);
    options.push({ id, label: String(label) });
  }

  return options;
}

function filterRows(html, options) {
  // Annotate the existing sample rows with their pipeline id and add the
  // status caption (above the table) and the no-results fallback (below it).
  const t0 = html.indexOf('<table class="sample">');
  const close = t0 === -1 ? -1 : html.indexOf("</table>", t0);
  const filterable = t0 !== -1 && close !== -1 && options.length > 0;

  let out = html;
  if (filterable) {
    const byLabel = new Map(options.map((o) => [esc(o.label), o.id]));
    const chunk =
      '<p class="filter-status" id="filter-status" aria-live="polite"></p>\n' +
      html
        .slice(t0, close + 8)
        .replace(
          '<table class="sample">',
          '<table class="sample" id="sample-rows">',
        )
        .replace(/<tr><th scope="row">([^<]*)<\/th>/g, (whole, cell) => {
          const id = byLabel.get(cell.split(" \u00b7 ")[0]);
          return id
            ? `<tr data-pipeline="${esc(id)}"><th scope="row">${cell}</th>`
            : whole;
        }) +
      '\n<p class="no-results" id="sample-empty" hidden>No sample rows for this pipeline.</p>';
    out = html.slice(0, t0) + chunk + html.slice(close + 8);
  }

  // Heading with the "Show" select to its right, disabled until the script runs.
  if (filterable) {
    const control =
      '<div class="sample-head"><h2>What changed in the sample</h2>' +
      '<label class="filter">Show <select id="pipeline-filter" disabled>' +
      '<option value="" selected>All pipelines</option>' +
      options
        .map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`)
        .join("") +
      "</select></label></div>";
    out = out.replace("<h2>What changed in the sample</h2>", control);
  }

  return { out, filterable };
}

function annotateSample(out, pipelines) {
  // One sentence after the sample summary; the row count comes from the report.
  const orders = pipelines
    .map((p) => obj(p.before).orders)
    .find((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
  const note = orders
    ? `Highlighting shows which ID digits changed in this ${orders.toLocaleString("en-US")}-row sample.`
    : "Highlighting shows which ID digits changed in this sample.";
  const h2At = out.indexOf("What changed in the sample</h2>");
  const pEnd = h2At === -1 ? -1 : out.indexOf("</p>", h2At);
  if (pEnd !== -1)
    out =
      out.slice(0, pEnd + 4) +
      `\n<p class="note">${esc(note)}</p>` +
      out.slice(pEnd + 4);

  out = out.replace(
    "What changed in the sample</h2>",
    "What changed in the " + orders + "-row sample</h2>",
  );
  out = out.replace(
    "Highlighting shows which ID digits changed in this " +
      orders +
      "-row sample.",
    "The highlighted digits show where two different IDs became identical.",
  );
  return out;
}

function dateRange(out, r) {
  const startDate = r.shift?.startedAt?.slice(0, 10);
  const endDate = r.shift?.endedAt?.slice(0, 10);
  if (
    startDate !== endDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endDate)
  ) {
    out = out.replace(
      /Run (\d\d:\d\d:\d\d)–(\d\d:\d\d:\d\d) UTC/,
      (_, start, end) =>
        startDate + " " + start + " to " + endDate + " " + end + " UTC",
    );
  }
  return out;
}

export function edition(html, report) {
  if (
    typeof html !== "string" ||
    !html.includes("<h2>What changed in the sample</h2>")
  )
    return html;

  const r = obj(report);
  const gate = obj(r.gate);
  const pipelines = arr(r.pipelines).filter((p) => p && typeof p === "object");

  const revision =
    [r.revision, gate.revision].find(
      (v) => typeof v === "string" && HEX40.test(v),
    ) ?? null;
  const short = revision ? revision.slice(0, 7) : null;
  const analysisId =
    typeof gate.analysisId === "string" && UUID.test(gate.analysisId)
      ? gate.analysisId
      : null;

  const options = getOptions(pipelines);
  const annotated = filterRows(html, options);
  const filterable = annotated.filterable;
  let out = annotateSample(annotated.out, pipelines);
  // Provenance: "Run <short revision>" in the header, links right below it.
  if (short)
    out = out.replace(
      "</strong> Morning report ",
      `</strong> Morning report \u00b7 ${esc(short)} `,
    );
  const links = [`<a href="${REPO}">GitHub</a>`];
  if (revision)
    links.push(
      `<a href="${REPO}/tree/${revision}">Source at ${esc(short)}</a>`,
    );
  links.push('<a href="report.json">Report JSON</a>');
  links.push('<a href="events.jsonl.gz" download>Full log (.gz)</a>');
  if (analysisId)
    links.push(
      `<a href="https://sonarcloud.io/api/qualitygates/project_status?analysisId=${analysisId}">Sonar result</a>`,
    );
  links.push('<a href="morning.pdf">PDF</a>');
  links.push('<a href="run.json">Run settings</a>');
  links.push(
    `<a href="${REPO}/blob/1d40d65f627120b076abdda2c01d087afe3f5ee4/evidence/build.md">How it was built</a>`,
  );
  out = out.replace(
    "</header>",
    `</header>\n<nav class="links" aria-label="Run evidence">${links.join("")}</nav>`,
  );

  out = dateRange(out, r);
  out = out.replace("</style>", "\n" + CSS + "</style>");
  if (filterable) out = out.replace("</body>", SCRIPT + "\n</body>");
  return out;
}
