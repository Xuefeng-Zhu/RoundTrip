import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hourlySnapshot, scanEvents } from "../src/cli.mjs";
import { renderComparison } from "../src/comparison.mjs";

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "roundtrip-morning-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const logged = (fields) => ({
  ts: "2026-12-21T09:00:00.000Z",
  type: "hourly-review",
  hour: 2,
  batches: 8,
  orders: 4096,
  losses: 21,
  remaining: 0,
  ...fields,
});

const continueReview = {
  ts: "2026-12-21T02:00:00.000Z",
  hour: 1,
  batches: 10,
  orders: 5120,
  losses: 7,
  remaining: 0,
  review: "CONTINUE",
};
const unconfirmedReview = {
  ts: "2026-12-21T03:00:00.000Z",
  hour: 2,
  batches: 20,
  orders: 10240,
  losses: 9,
  remaining: 0,
  review: "UNCONFIRMED",
  reason: "unavailable",
};
const investigateReview = {
  ts: "2026-12-21T04:00:00.000Z",
  hour: 3,
  batches: 30,
  orders: 15360,
  losses: 12,
  remaining: 4,
  review: "INVESTIGATE",
};

const shift = {
  batches: 20,
  orders: 10240,
  losses: 9,
  remaining: 0,
  elapsedMs: 6 * 3600000 + 10 * 60000,
  perAdapter: {},
};
const baseReport = {
  runId: "run-morning",
  mode: "offline",
  source: "synthetic CSV",
  verdict: "needs_review",
  revision: "8f2a7c1d4e5b6a9f0c1d2e3f4a5b6c7d8e9f0a1b",
  gate: { status: "OK", analysisId: "AXY-2000-123" },
  pipelines: [
    {
      id: "json",
      label: "JSON",
      before: {
        orders: 12,
        findings: [{ row: 2, field: "order_id", expected: "1", actual: 2 }],
      },
      after: { findings: [] },
      control: [],
    },
  ],
  shift,
};

// ------------------------------------------------- report.json hourly snapshots

test("snapshot keeps a confirmed review and invents no reason", () => {
  assert.deepEqual(hourlySnapshot(logged({ review: "CONTINUE" })), {
    ts: "2026-12-21T09:00:00.000Z",
    hour: 2,
    batches: 8,
    orders: 4096,
    losses: 21,
    remaining: 0,
    review: "CONTINUE",
  });
  assert.ok(!("reason" in hourlySnapshot(logged({ review: "INVESTIGATE" }))));
});

test("snapshot keeps UNCONFIRMED with its recorded reason", () => {
  for (const reason of [
    "unavailable",
    "invalid-action",
    "inconsistency",
    "invalid-input",
  ]) {
    const snapshot = hourlySnapshot(logged({ review: "UNCONFIRMED", reason }));
    assert.equal(snapshot.review, "UNCONFIRMED");
    assert.equal(snapshot.reason, reason);
  }
});

test("invalid review strings become UNCONFIRMED and never leak through", () => {
  for (const review of [
    "GO ON",
    "continue",
    "",
    "   ",
    "CONTINUE.",
    "CHECK_SONAR",
    "I choose CONTINUE",
    "CONTINUE INVESTIGATE",
    null,
    undefined,
    42,
    ["CONTINUE"],
  ]) {
    const snapshot = hourlySnapshot(logged({ review }));
    assert.equal(snapshot.review, "UNCONFIRMED");
    assert.equal(snapshot.reason, "invalid-input");
  }
  const markup = hourlySnapshot(logged({ review: "</script><b>GO</b>" }));
  assert.ok(!JSON.stringify(markup).includes("</script>"));
});

test("unknown reasons are dropped; only safe enums survive", () => {
  const snapshot = hourlySnapshot(
    logged({ review: "CONTINUE", reason: "model-was-unsure" }),
  );
  assert.equal(snapshot.review, "CONTINUE");
  assert.ok(!("reason" in snapshot));
  const coerced = hourlySnapshot(
    logged({ review: "GO ON", reason: "model-was-unsure" }),
  );
  assert.equal(coerced.review, "UNCONFIRMED");
  assert.equal(coerced.reason, "invalid-input");
});

test("non-hourly or malformed events and bad counts yield no unsafe snapshot", () => {
  assert.equal(hourlySnapshot(null), null);
  assert.equal(hourlySnapshot("hourly-review"), null);
  assert.equal(hourlySnapshot({ type: "batch", review: "CONTINUE" }), null);
  const snapshot = hourlySnapshot(
    logged({
      review: "CONTINUE",
      ts: 9,
      hour: -1,
      batches: 1.5,
      orders: -2,
      losses: "many",
      remaining: null,
    }),
  );
  assert.equal(snapshot.ts, null);
  assert.equal(snapshot.hour, null);
  assert.equal(snapshot.batches, null);
  assert.equal(snapshot.orders, null);
  assert.equal(snapshot.losses, null);
  assert.equal(snapshot.remaining, null);
  assert.equal(snapshot.review, "CONTINUE");
});

test("scanEvents bounds the renderer tail but reports every hour", async (t) => {
  const dir = temporary(t);
  const filler = Array.from({ length: 400 }, (_, i) =>
    JSON.stringify({ ts: "2026-12-21T02:01:00.000Z", type: "batch", seed: i }),
  );
  writeFileSync(
    join(dir, "events.jsonl"),
    [
      JSON.stringify({ ...continueReview, type: "hourly-review" }),
      ...filler,
      JSON.stringify({ ...investigateReview, type: "hourly-review" }),
      "not json",
    ].join("\n") + "\n",
  );

  const { tail, hourlyReviews } = await scanEvents(dir, 350);
  assert.equal(tail.length, 350);
  assert.ok(!tail.some((e) => e.type === "hourly-review" && e.hour === 1));
  assert.deepEqual(hourlyReviews, [continueReview, investigateReview]);
  assert.deepEqual(await scanEvents(join(dir, "missing")), {
    tail: [],
    hourlyReviews: [],
  });
});

// ------------------------------------------------------- comparison HTML

test("morning report leads with duration, once-counted sweep orders and the sample split", () => {
  const html = renderComparison(
    { ...baseReport, hourlyReviews: [continueReview] },
    [],
  );
  const morning = html.indexOf("Morning report");
  assert.ok(morning > -1);
  assert.ok(morning < html.indexOf('class="pipes"'));
  assert.ok(html.includes("in 6h 10m"));
  assert.ok(
    html.includes(
      "10,240 synthetic orders in 6h 10m. Each order counts once across pipelines",
    ),
  );
  assert.ok(html.includes("use a separate 12-order sample."));
  assert.ok(html.includes("No discrepancies remained after repair."));
  assert.ok(html.includes("Review the proposed column types"));
});

test("UNCONFIRMED and INVESTIGATE stay visible next to a green Sonar gate", () => {
  const html = renderComparison(
    {
      ...baseReport,
      hourlyReviews: [continueReview, unconfirmedReview, investigateReview],
    },
    [],
  );
  assert.ok(html.includes("Hourly checks · 3"));
  assert.ok(html.includes("UNCONFIRMED · 1"));
  assert.ok(html.includes("INVESTIGATE · 1"));
  assert.ok(html.includes("CONTINUE · 1"));
  assert.ok(html.includes("unavailable"));
  assert.ok(html.includes("Per-hour checks"));
  assert.ok(html.includes('<tr class="totals">'));
});

test("a blocked verdict is never softened into an approval", () => {
  const html = renderComparison(
    { ...baseReport, verdict: "blocked", hourlyReviews: [unconfirmedReview] },
    [],
  );
  assert.ok(html.includes("Approval blocked."));
});

test("no hourly checks is reported honestly and never as a pass", () => {
  const html = renderComparison({ ...baseReport, hourlyReviews: [] }, []);
  assert.ok(html.includes("Hourly checks · 0"));
  assert.ok(html.includes("No hourly checks were recorded for this shift"));
  assert.ok(!html.includes("Hourly checks · 1"));
  assert.ok(html.includes("No hourly checks recorded."));
});

test("run details show the exact revision and gate analysis ID", () => {
  const html = renderComparison(
    { ...baseReport, hourlyReviews: [continueReview] },
    [],
  );
  assert.ok(html.includes("Run details"));
  assert.ok(html.includes("Revision"));
  assert.ok(html.includes("8f2a7c1d4e5b6a9f0c1d2e3f4a5b6c7d8e9f0a1b"));
  assert.ok(html.includes("Gate analysis ID"));
  assert.ok(html.includes("AXY-2000-123"));
});

test("morning report escapes event text and never leaks raw markup", () => {
  const x = "</script><i>evil</i>";
  const html = renderComparison(
    {
      ...baseReport,
      hourlyReviews: [{ ...unconfirmedReview, ts: x, reason: x }],
    },
    [],
  );
  assert.ok(!html.includes(x));
  assert.ok(html.includes("&lt;/script&gt;"));
});

test("demo reports without a shift show no morning report", () => {
  const demo = { ...baseReport, hourlyReviews: undefined };
  delete demo.shift;
  const html = renderComparison(demo, []);
  assert.ok(!html.includes("Morning report"));
  assert.ok(html.includes('class="pipes"'));
});
