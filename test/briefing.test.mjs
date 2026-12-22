import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { renderBriefing } from "../src/briefing.mjs";

const archive = JSON.parse(
  readFileSync(
    new URL("../evidence/night-9f4edb5/report.json", import.meta.url),
    "utf8",
  ),
);
const clone = structuredClone;
const ok = (html, text) => assert.ok(html.includes(text), `missing: ${text}`);
const no = (html, text) => assert.ok(!html.includes(text), `found: ${text}`);

test("the archive reports scale, elapsed time and zero remaining without summed losses", () => {
  const html = renderBriefing(archive);
  ok(
    html,
    "All three repaired exports matched the source on 16,381,440 generated orders.",
  );
  ok(html, "Run 08:13:22–14:23:22 UTC · 6h 10m elapsed · 31,995 batches.");
  ok(html, "8,588,357");
  ok(html, 'data-label="Remaining after repair">0<');
  no(html, "17,176,714");
});

test("adjacent damaged IDs are shown restored, with the damage marked", () => {
  const html = renderBriefing(archive);
  ok(html, "ExcelJS · order_id");
  ok(html, "<mark>78</mark>");
  ok(html, "<mark>79</mark>");
  ok(html, "<mark>80</mark>");
  ok(html, "<code>123456789012345678</code>");
  ok(html, "<code>123456789012345679</code>");
  ok(html, "Reading IDs as text preserved every digit.");
});

test("the NA/NULL question appears only for a measured pandas sample", () => {
  const html = renderBriefing(archive);
  ok(html, "stay in the notes");
  ok(html, "Pandas treated both as missing");
  const unmeasured = clone(archive);
  unmeasured.pipelines.find((p) => p.id === "pandas").before.findings = [];
  const bare = renderBriefing(unmeasured);
  no(bare, "stay in the notes");
  ok(bare, "Review the column types");
  const without = clone(archive);
  without.pipelines = archive.pipelines.filter((p) => p.id !== "pandas");
  no(renderBriefing(without), "stay in the notes");
});

test("blocked, CHECK_SONAR and leftover discrepancies each hold the export", () => {
  const blocked = clone(archive);
  blocked.verdict = "blocked";
  const held = renderBriefing(blocked);
  ok(held, "Hold the export");
  ok(
    held,
    "Review the proposed column types and all outputs before applying this change.",
  );
  const sonar = clone(archive);
  sonar.reviewerAction = "CHECK_SONAR";
  ok(renderBriefing(sonar), "Check Sonar before proceeding");
  const left = clone(archive);
  left.shift.remaining = 3;
  const sweep = renderBriefing(left);
  ok(sweep, "Hold the export");
  ok(sweep, "The verifier found 3 discrepancies after repair.");
});

test("hostile label, finding and review text are escaped everywhere", () => {
  const html = renderBriefing({
    reviewerAction: "INSPECT_POLICY",
    policy: { note: "text" },
    pipelines: [
      {
        id: "p1",
        label: `<script>label()</script>"><img src=x onerror=alert(1)>`,
        control: [],
        before: {
          orders: 2,
          findings: [
            {
              row: 2,
              field: "<b>order_id</b>",
              expected: "<script>expected()</script>",
              actual: `"'><svg onload=alert(1)>`,
            },
          ],
        },
      },
    ],
    hourlyReviews: [
      {
        ts: "2026-12-22T09:00:00.000Z",
        hour: 1,
        orders: 5,
        review: "<script>review()</script>",
      },
    ],
    shift: { orders: 5, remaining: 0, elapsedMs: 3600000 },
  });
  for (const raw of ["<script>", "<img", "<svg", "<b>order_id</b>"])
    no(html, raw);
  ok(
    html,
    "&lt;script&gt;label()&lt;/script&gt;&quot;&gt;&lt;img src=x onerror=alert(1)&gt;",
  );
  ok(html, "&lt;b&gt;order_id&lt;/b&gt;");
  ok(html, "&lt;script&gt;expected()&lt;/script&gt;");
  ok(html, "&quot;&#39;&gt;&lt;svg onload=alert(1)&gt;");
  ok(html, "&lt;script&gt;review()&lt;/script&gt;");
});

test("missing report data renders honest placeholders", () => {
  const placeholders = [
    "The run has incomplete results.",
    "Sample results not recorded.",
    "No per-pipeline totals were recorded.",
    "No hourly reviews were recorded.",
    "date not recorded",
    "time window not recorded",
    "Sonar unchecked",
    "mode not recorded",
    "No column policy was recorded.",
  ];
  for (const report of [undefined, null, {}])
    for (const text of placeholders) ok(renderBriefing(report), text);
});

test("a failed sample repair is never claimed as restored", () => {
  const html = renderBriefing({
    shift: { orders: 10, remaining: 0 },
    pipelines: [
      {
        id: "a",
        label: "Alpha",
        control: [],
        before: {
          orders: 10,
          distinctIds: 5,
          findings: [
            {
              code: "DUPLICATE_ORDER_ID",
              row: 2,
              field: "order_id",
              expected: "001",
              actual: "1",
            },
            {
              code: "DUPLICATE_ORDER_ID",
              row: 3,
              field: "order_id",
              expected: "002",
              actual: "1",
            },
          ],
        },
        after: {
          orders: 10,
          distinctIds: 10,
          findings: [
            { row: 2, field: "order_id", expected: "001", actual: "001" },
          ],
        },
      },
    ],
  });
  ok(html, "Some repairs remain unverified.");
  ok(html, "Not verified");
  ok(
    html,
    "The sweep found no discrepancies after repair. Some sample exports still need verification.",
  );
  no(html, "preserved every digit");
  no(html, "matched the source on 10");
});

test("missing and duplicate hourly checks are counted against elapsed hours", () => {
  const gap = renderBriefing({
    shift: { elapsedMs: 4 * 3600000 },
    hourlyReviews: [
      { hour: 1, review: "CONTINUE" },
      { hour: 3, review: "CONTINUE" },
    ],
  });
  ok(gap, "2 of 2 hourly reviews recommended continuing.");
  ok(gap, "2 of 4 expected checks missing.");
  const twice = renderBriefing({
    shift: { elapsedMs: 2 * 3600000 },
    hourlyReviews: [
      { hour: 1, review: "CONTINUE" },
      { hour: 1, review: "CONTINUE" },
    ],
  });
  ok(twice, "1 of 2 expected checks missing.");
  const none = renderBriefing({ shift: { elapsedMs: 6 * 3600000 } });
  ok(none, "No hourly reviews were recorded.");
  ok(none, "6 of 6 expected checks missing.");
});

test("a seventh INVESTIGATE and eighth UNCONFIRMED review stay visible", () => {
  const extended = clone(archive);
  extended.shift.elapsedMs = 8 * 3600000 + 5 * 60000;
  extended.hourlyReviews = [
    ...archive.hourlyReviews,
    {
      ts: "2026-12-22T15:13:24.000Z",
      hour: 7,
      orders: 17000000,
      review: "INVESTIGATE",
    },
    {
      ts: "2026-12-22T16:13:24.000Z",
      hour: 8,
      orders: 17500000,
      review: "UNCONFIRMED",
    },
  ];
  const html = renderBriefing(extended);
  ok(html, "6 of 8 hourly reviews recommended continuing.");
  ok(html, "Hour 7 · INVESTIGATE");
  ok(html, "Hour 8 · UNCONFIRMED");
  ok(html, "<strong>INVESTIGATE</strong>");
  ok(html, "<strong>UNCONFIRMED</strong>");
  ok(html, "15:13:24 UTC");
  ok(html, "16:13:24 UTC");
  assert.ok(
    html.indexOf("Hour 7 · INVESTIGATE") < html.indexOf("Hour 8 · UNCONFIRMED"),
  );
  no(html, "expected checks missing");
});

test("a short offline run with one repaired pipeline reads as a single success", () => {
  const html = renderBriefing({
    mode: "offline",
    shift: {
      orders: 5,
      batches: 1,
      remaining: 0,
      elapsedMs: 300000,
      perAdapter: { a: { baselineFindings: 1, losses: 0, remaining: 0 } },
    },
    pipelines: [
      {
        id: "a",
        label: "Alpha",
        control: [],
        before: {
          orders: 2,
          findings: [{ row: 2, field: "zip", expected: "00501", actual: 501 }],
        },
        after: { orders: 2, findings: [] },
      },
    ],
    hourlyReviews: [
      {
        ts: "2026-12-22T09:00:00.000Z",
        hour: 1,
        orders: 2,
        review: "CONTINUE",
      },
    ],
  });
  ok(html, "The repaired export matched the source on 5 generated orders.");
  ok(html, "The repaired sample matched the source.");
  ok(html, "5m elapsed");
  ok(html, "1 batch");
  no(html, "live Omega");
  ok(html, "1 of 1 hourly review recommended continuing.");
});
