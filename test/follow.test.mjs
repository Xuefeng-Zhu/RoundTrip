import assert from "node:assert/strict";
import test from "node:test";
import { renderFollow } from "../examples/press/follow.mjs";

const report = {
  runId: "sample-21", revision: "50d7d46",
  startedAt: "2026-12-23T01:00:00.000Z", endedAt: "2026-12-23T02:01:02.003Z",
  verdict: "needs_review", reviewerAction: "INSPECT_POLICY",
  runtime: { crew: "tirion", providerProfile: "chatgpt", model: "sample" },
  gate: { status: "ERROR", analysisId: "gate-22" },
  shift: {
    orders: 1234, batches: 3, remaining: 1, elapsedMs: 3662003,
    perAdapter: {
      exceljs: { baselineFindings: 101, losses: 98765, remaining: 0 },
      json: { baselineFindings: 102, losses: 98765, remaining: 0 },
      pandas: { baselineFindings: 103, losses: 98765, remaining: 1 },
    },
  },
  hourlyReviews: [{ ts: "2026-12-23T02:00:00.000Z", hour: 1, orders: 1100,
    review: "UNCONFIRMED", reason: "inconsistency" }],
};
const retail = {
  rows: 42, baseline: { differences: 1 }, repair: { differences: 0 },
  witnesses: [{ worksheetRow: 17, quantity: -3, field: "UnitPrice",
    original: 0.002, readBack: 0, preserved: 0.002 }],
};

test("shared orders, findings and review decisions stay separate", () => {
  const html = renderFollow(report, retail);
  for (const text of ["1,234", "1h 01m 02.003s", "HELD", "pending review", "ERROR",
    "gate-22", "needs_review", "INSPECT_POLICY", "02:00:00.000", "1,100",
    "UNCONFIRMED · inconsistency", "42 workbook rows", "0.002", "Differences remain"]) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /Pandas<\/th><td>103<\/td><td>1<\/td>/);
  assert.doesNotMatch(html, /98,?765|3,702|The numbers match/);
});

test("the lead explains the collision and the data owner's hold", () => {
  const html = renderFollow(report, retail);
  assert.match(html, /18-digit order IDs ending in …678 and …679 both read back as …680/);
  assert.match(html, /IDs and ZIP codes as text and amounts as numbers/);
  assert.match(html, /HELD<\/strong> for the data owner/);
  assert.match(html, /Findings count differences, not unique orders/);
});

test("the code gate links to one encoded analysis and the independent run links to its commit", () => {
  const html = renderFollow({ ...report, gate: { ...report.gate, analysisId: 'a/b &"#' } }, retail);
  assert.ok(html.includes('href="https://sonarcloud.io/api/qualitygates/project_status?analysisId=a%2Fb%20%26%22%23">a/b &amp;&quot;#</a>'));
  assert.ok(html.includes('href="https://github.com/Xuefeng-Zhu/RoundTrip/commit/50d7d46">50d7d46</a>'));
  assert.match(html, /Final review <strong>INSPECT_POLICY/);
});

test("the video and three retrospective decisions belong to the earlier run", () => {
  const html = renderFollow(report, retail);
  assert.match(html, /video follows the earlier run/);
  assert.match(html, /&amp;t=68s">At 1:08 it shows PR #5/);
  assert.match(html, /Claude Opus 5\.5 via Kiro CLI returned CONTINUE for hour 5, CONTINUE for hour 6 and INSPECT_POLICY on final review/);
  assert.match(html, /Hour 2 remained disputed\. The export from the original run of 18,377,216 orders stayed on hold/);
});

test("PR #5 started manually and PR #6 handed off automatically after launch", () => {
  const html = renderFollow(report, retail);
  assert.match(html, /PR #5 · Manual start/);
  assert.match(html, /PR #6<\/a> · Automatic handoff/);
  assert.match(html, /An operator launched <code>watch:pr<\/code>/);
  assert.match(html, /two implicit sorts \(S2871\)/);
  assert.match(html, /On ERROR the watcher <a [^>]+>called Tirion once<\/a>/);
  assert.match(html, /After review and 150 passing tests, the operator/);
  assert.match(html, /Human review required/);
  for (const path of [
    "pull/6",
    "actions/runs/51265208020/job/158356542646",
    "blob/main/evidence/shift-build/sonar-a.json",
    "commit/6088a6f61735b6401a1d8a1d769d9e497857dbf1",
    "runs/158358284101",
    "actions/runs/51265628174/job/158357924846",
  ]) assert.ok(html.includes(`href="https://github.com/Xuefeng-Zhu/RoundTrip/${path}"`), path);
});

test("an empty review log needs a clearly marked preview", () => {
  const empty = { ...report, hourlyReviews: [] };
  assert.throws(() => renderFollow(empty, retail), /hourly reviews/);
  const html = renderFollow(empty, retail, { preview: true });
  assert.match(html, /Preview · Incomplete edition/);
  assert.match(html, /No hourly reviews recorded/);
  assert.doesNotMatch(html, /UNCONFIRMED/);
});

test("report and workbook text cannot introduce markup", () => {
  const text = `</script><i title="'&">`;
  const html = renderFollow({ ...report, runId: text, verdict: "blocked",
    hourlyReviews: [{ ...report.hourlyReviews[0], reason: text }] },
    { ...retail, witnesses: [{ ...retail.witnesses[0], field: text }] });
  assert.equal(html.split("&lt;/script&gt;&lt;i title=&quot;&#39;&amp;&quot;&gt;").length, 4);
  assert.doesNotMatch(html, /<\/?script|<i title=/i);
  assert.match(html, /Verdict <strong>blocked/);
});

test("sources and both handoffs work without a script", () => {
  const html = renderFollow(report, retail);
  for (const file of ["original.csv", "proposed-policy.json", "report.json", "retail.json",
    "run.json", "events.jsonl.gz"]) assert.ok(html.includes(`href="./${file}"`), file);
  assert.ok(html.includes('href="https://xuefeng-zhu.github.io/RoundTrip/follow-up/RoundTrip.pdf">PDF edition</a>'));
  assert.ok(html.includes('href="https://xuefeng-zhu.github.io/RoundTrip/follow-up/">https://xuefeng-zhu.github.io/RoundTrip/follow-up/</a>'));
  assert.ok(html.includes('href="https://doi.org/10.24432/C5BW33"'));
  assert.ok(html.includes('href="https://github.com/Xuefeng-Zhu/RoundTrip/pull/5"'));
  const notes = Array.from(html.matchAll(/href="data:text\/plain;charset=utf-8,([^"]+)"/g),
    match => decodeURIComponent(match[1]));
  assert.equal(notes.length, 2);
  assert.match(notes[0], /Keep distinct/);
  assert.match(notes[1], /Request mapping clarification/);
  for (const note of notes) {
    for (const text of ["HELD", "sample-21", "1,234", "INSPECT_POLICY", "…684", "…688", "…689"]) {
      assert.ok(note.includes(text), text);
    }
  }
});
