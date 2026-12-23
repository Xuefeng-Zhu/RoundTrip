import { readFileSync } from "node:fs";

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => entities[c]);
const count = value => esc(value.toLocaleString("en-US"));
const asset = (name, mime) => `data:${mime};base64,${readFileSync(new URL(name, import.meta.url)).toString("base64")}`;
const repo = "https://github.com/Xuefeng-Zhu/RoundTrip";
const edition = "https://xuefeng-zhu.github.io/RoundTrip/follow-up/";
const notes = [[8, "…684", "NA"], [12, "…688", "empty field"], [13, "…689", "NULL"]];

function duration(ms) {
  const pad = n => String(n).padStart(2, "0");
  return `${Math.floor(ms / 3600000)}h ${pad(Math.floor(ms / 60000) % 60)}m ${pad(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, "0")}s`;
}

function ledger({ shift, hourlyReviews, gate, verdict, reviewerAction }) {
  const adapters = [["exceljs", "ExcelJS"], ["json", "JSON"], ["pandas", "Pandas"]];
  return `<div class="columns ledger">
    <section><h2>Findings by adapter</h2>
    <table><thead><tr><th>Adapter</th><th>Before</th><th>After repair</th></tr></thead>
    <tbody>${adapters.map(([id, name]) => {
      const a = shift.perAdapter[id];
      return `<tr><th scope="row">${name}</th><td>${count(a.baselineFindings)}</td><td>${count(a.remaining)}</td></tr>`;
    }).join("")}</tbody></table>
    <p>All three adapters checked the same orders. Findings count differences, not unique orders. After repair, ${count(shift.remaining)} remained.</p>
    <p>Sonar code gate <strong>${esc(gate.status)}</strong> · Analysis <a href="https://sonarcloud.io/api/qualitygates/project_status?analysisId=${esc(encodeURIComponent(gate.analysisId))}">${esc(gate.analysisId)}</a>. The gate checks code, not export policy.</p></section>
    <section><h2>Hourly reviews</h2>
    ${hourlyReviews.length ? `<table><thead><tr><th>Hour</th><th>UTC</th><th>Orders</th><th>Action</th></tr></thead>
    <tbody>${hourlyReviews.map(r => `<tr><th scope="row">${count(r.hour)}</th><td>${esc(r.ts.slice(11, -1))}</td><td>${count(r.orders)}</td><td>${esc(r.review)}${r.reason ? ` · ${esc(r.reason)}` : ""}</td></tr>`).join("")}</tbody></table>` : "<p>No hourly reviews recorded yet.</p>"}
    <p>Final review <strong>${esc(reviewerAction)}</strong> · Verdict <strong>${esc(verdict)}</strong></p></section>
  </div>`;
}

function decision(report) {
  const memo = `Data owner handoff — HELD pending review
Run ${report.runId} · ${report.shift.orders.toLocaleString("en-US")} shared synthetic orders
${report.reviewerAction} · ${report.verdict}
Original CSV record / order ending / note
${notes.map(row => row.join(" / ")).join("\n")}
Keep notes as text until confirmed. Rerun before release.`;
  const choice = (id, label, checked) => `<input type="radio" name="choice" id="${id}" ${checked}>
    <label for="${id}">${label}</label>
    <a class="download" download="handoff.txt" href="data:text/plain;charset=utf-8,${esc(encodeURIComponent(`${memo}\nChoice — ${label}\n`))}">Download handoff ↓</a>`;
  return `<section class="desk"><div class="strap">Decision Desk <span>For the data owner</span></div>
    <div class="columns"><div><h2>Does a blank mean missing?</h2>
    <p>Read the original CSV by logical record. Count the header as 1 and keep multiline notes together.</p>
    <table><thead><tr><th>Record</th><th>Order ending</th><th>Note</th></tr></thead>
    <tbody>${notes.map(([n, id, text]) => `<tr><th scope="row">${n}</th><td>${id}</td><td>${text}</td></tr>`).join("")}</tbody></table></div>
    <div><p><b>NA</b> and <b>NULL</b> contain letters. The empty field contains none. Treating all three as missing erases that distinction.</p>
    <p>Hold the export. Retain text until the data owner confirms the mapping. Rerun before release.</p>
    <fieldset><legend>Local choice · Nothing is sent</legend>
    ${choice("keep", "Keep distinct", "checked")}
    ${choice("ask", "Request mapping clarification", "")}</fieldset></div></div>
    <footer>Source files <a download href="./original.csv">original.csv</a> <a download href="./proposed-policy.json">proposed-policy.json</a> <a download href="./report.json">report.json</a></footer></section>`;
}

function fieldNotes(retail) {
  return `<header class="strap">The RoundTrip Post <span>Field notes · 02</span></header>
    <article><p class="kicker">Public data / UCI Online Retail</p>
    <h2 class="feature">When a fraction of a penny becomes zero</h2>
    <p class="standfirst">Across ${count(retail.rows)} workbook rows, rounding each unit price produced ${count(retail.baseline.differences)} differences. Keeping the source number produced ${count(retail.repair.differences)}.</p>
    <div class="columns"><div><h3>Two simulated JSON exports</h3>
    <p>One candidate policy applies <code>Number(price.toFixed(2))</code> per unit. The other keeps the source JavaScript number. We compared both readbacks with the public workbook.</p>
    <p>These are real values under simulated rules, not evidence of a retailer’s export practice or financial loss.</p></div>
    <div><h3>From the worksheet</h3>
    ${retail.witnesses.slice(0, 2).map(w => `<p>Row <b>${count(w.worksheetRow)}</b> · Quantity ${count(w.quantity)} · ${esc(w.field)}<br>Source <b>${esc(w.original)}</b> · Rounded <b>${esc(w.readBack)}</b> · Preserved <b>${esc(w.preserved)}</b></p>`).join("")}</div></div>
    <blockquote>For the finance owner — should we round subpenny prices per unit, at the line total or on the invoice?</blockquote>
    <p class="credit">Chen, D. (2015). <a href="https://doi.org/10.24432/C5BW33">Online Retail</a>, UCI · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · Numeric selection and simulated exports · <a href="./retail.json">retail.json</a> · <a href="${repo}/blob/main/examples/retail.md">Method</a></p></article>`;
}

function dispatches() {
  return `<article class="dispatch"><p class="kicker">Engineering / The handoff</p>
    <h2>Two blocked PRs. Two ways to start a repair.</h2>
    <div class="columns"><div><h3>PR #5 · Manual start</h3><p>Tests passed at <a href="${repo}/commit/79fa99c"><code>79fa99c</code></a>. Sonar flagged Git’s inherited PATH. Omega blocked the merge. An operator started the repair. Omega delegated it to Tirion, which fixed the path. All 114 tests passed and the fresh gate returned OK.</p>
    <p><a href="${repo}/pull/5">PR #5</a> · <a href="${repo}/actions/runs/51256684308/job/158328738454">Job log</a> · <a href="${repo}/blob/main/evidence/pr5-repair.json">Repair receipt</a></p></div>
    <div><h3><a href="${repo}/pull/6">PR #6</a> · Automatic handoff</h3><p>An operator launched <code>watch:pr</code>. Sonar flagged two implicit sorts (S2871). <a href="${repo}/actions/runs/51265208020/job/158356542646">Omega blocked the merge</a>. On ERROR the watcher <a href="${repo}/blob/main/evidence/shift-build/sonar-a.json">called Tirion once</a>. After review and 150 passing tests, the operator <a href="${repo}/commit/6088a6f61735b6401a1d8a1d769d9e497857dbf1">pushed an explicit comparator</a>.</p>
    <p><a href="${repo}/runs/158358284101">Sonar passed</a> · <a href="${repo}/actions/runs/51265628174/job/158357924846">Omega OK</a> · Human review required</p></div></div></article>
    <aside><div class="strap">From the archive <span>Earlier issue · 1d40d65</span></div>
    <p>The video follows the earlier run. <a href="https://www.youtube.com/watch?v=4mLEtn92Elo&amp;t=68s">At 1:08 it shows PR #5</a>. Claude Opus 5.5 via Kiro CLI returned CONTINUE for hour 5, CONTINUE for hour 6 and INSPECT_POLICY on final review. Hour 2 remained disputed. The export from the original run of 18,377,216 orders stayed on hold. <a href="https://xuefeng-zhu.github.io/RoundTrip/1d40d65/#supplement">Read the supplement</a></p></aside>`;
}

export function renderFollow(report, retail, { preview = false } = {}) {
  if (!preview && !report.hourlyReviews.length) throw new Error("Missing hourly reviews");
  const { shift, runtime } = report;
  const headline = shift.remaining === 0 ? "The numbers match. The notes still need a ruling." : "Differences remain. The export must wait.";
  const banner = preview ? '<div class="preview">Preview · Incomplete edition</div>' : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>The RoundTrip Post — Follow-up Edition</title><style>
@font-face{font-family:Post;src:url(${asset("Chomsky.woff2", "font/woff2")})}
@font-face{font-family:News;src:url(${asset("Newsreader.woff", "font/woff")})}
${readFileSync(new URL("follow.css", import.meta.url), "utf8")}
</style></head><body><main>
<div class="page">${banner}
<nav aria-label="Edition sources"><a href="${edition}RoundTrip.pdf">PDF edition</a><a href="./events.jsonl.gz">Raw events.jsonl.gz</a><a href="${repo}/tree/gh-pages/runs/50d7d46">Run archive</a><a href="${repo}">Project repo</a></nav>
<header><div class="mast">The RoundTrip Post</div>
<div class="strap">December 23, 2026 <span>Follow-up Edition · 50d7d46</span></div></header>
<div class="summary"><div><strong>${count(shift.orders)}</strong> shared synthetic orders</div><div><strong>HELD</strong> for the data owner</div></div>
<div class="lead"><div><h1>${headline}</h1>
<p class="standfirst">When converted to numbers, two 18-digit order IDs ending in …678 and …679 both read back as …680.</p>
<p>Keep IDs and ZIP codes as text and amounts as numbers. The export is pending review by the data owner.</p></div>
<img src="${asset("press.svg", "image/svg+xml")}" width="640" height="359" alt="Engraving of a printing press"></div>
${ledger(report)}${decision(report)}
<footer class="credit provenance"><strong>Independent Tirion run</strong> · Signed-in ChatGPT without Nexus · ${esc(runtime.crew)} / ${esc(runtime.providerProfile)} / ${esc(runtime.model)}<br>
${esc(report.startedAt)} – ${esc(report.endedAt)} UTC · ${esc(duration(shift.elapsedMs))} · ${count(shift.batches)} batches<br>
Run ${esc(report.runId)} · <a href="./run.json">Run settings</a> · Commit <a href="${repo}/commit/${esc(encodeURIComponent(report.revision))}">${esc(report.revision)}</a><br>
Full online edition · <a href="${edition}">${edition}</a></footer></div>
<div class="page">${banner}${fieldNotes(retail)}${dispatches()}</div>
</main></body></html>`;
}
