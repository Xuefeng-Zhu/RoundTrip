import test from "node:test";
import assert from "node:assert/strict";
import { createCrew } from "../src/agents.mjs";
import { hourlySnapshot } from "../src/cli.mjs";
import { requestReview } from "../src/review.mjs";
import { runHourlyReview } from "../src/sweep.mjs";
import { runFinalReview } from "../src/pipeline.mjs";
import { renderBriefing } from "../src/briefing.mjs";
import { recheck } from "../examples/recheck-1d40d65.mjs";

const totals = {
  batches: 28452,
  orders: 14567424,
  losses: 15274632,
  remaining: 0,
};
const summary = {
  phase: "final",
  repaired: { counts: { findings: 0 } },
  shift: totals,
  sonar: "OK",
  allTextNegativeControl: {
    observedNumericTypeFailures: 36,
    expectedNumericTypeFailures: 36,
  },
};

test("Omega HTTP 402 is visible in both reviews and never leaks the provider body", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { message: "sensitive detail" } }, { status: 402 }),
  );
  const crew = createCrew({ FIREWORKS_API_KEY: "dummy" });
  const result = await runHourlyReview({
    hour: 5,
    totals,
    hourlyReview: crew.review,
  });
  assert.deepEqual(result, {
    review: "UNCONFIRMED",
    reason: "payment-required",
  });
  const row = hourlySnapshot({
    type: "hourly-review",
    hour: 5,
    ...totals,
    ...result,
  });
  const final = await runFinalReview(summary, crew.review);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(final.verdict, "blocked");
  assert.equal(final.review.reason, row.reason);
  const html = renderBriefing({ ...final, hourlyReviews: [row] });
  assert.match(html, /UNCONFIRMED<\/strong> · HTTP 402/);
  assert.doesNotMatch(
    html + JSON.stringify({ final, row }),
    /sensitive detail|dummy/,
  );
});

test("transient failures get at most one retry with a bounded delay", async () => {
  for (const [error, reason] of [
    [{ status: 429, retryAfterMs: 2400 }, "rate-limited"],
    [{ status: 503 }, "provider-error"],
    [{ name: "TimeoutError" }, "timeout"],
    [{ cause: { code: "ECONNRESET" } }, "network-error"],
  ]) {
    const waits = [];
    let calls = 0;
    const result = await requestReview(
      () => {
        calls++;
        throw error;
      },
      {},
      (ms) => waits.push(ms),
    );
    assert.equal(calls, 2);
    assert.deepEqual(waits, [error.retryAfterMs ?? 1000]);
    assert.deepEqual(result, { reason, attempt: 2 });
  }
});

test("a transient outage can recover on the second attempt", async () => {
  let calls = 0;
  const result = await runHourlyReview({
    hour: 6,
    totals,
    hourlyReview: () => {
      if (++calls === 1) throw { status: 502 };
      return "CONTINUE";
    },
  });
  assert.deepEqual(result, { review: "CONTINUE", attempts: 2 });
  assert.equal(
    hourlySnapshot({ type: "hourly-review", ...result }).attempts,
    2,
  );
});

test("permanent failure, long Retry-After, missing and contradictory answers stay blocked", async () => {
  for (const [ask, reason] of [
    [
      () => {
        throw { status: 403 };
      },
      "access-denied",
    ],
    [
      () => {
        throw { status: 429, retryAfterMs: 15000 };
      },
      "rate-limited",
    ],
    [() => createCrew({}), "missing-key"],
    [() => undefined, "invalid-action"],
    [() => "INVESTIGATE", "inconsistency"],
    [() => "invented answer", "invalid-action"],
  ]) {
    let calls = 0;
    const result = await runFinalReview(summary, () => {
      calls++;
      return ask();
    });
    assert.equal(calls, 1);
    assert.equal(result.verdict, "blocked");
    assert.equal(result.reviewerAction, "UNCONFIRMED");
    assert.equal(result.review.reason, reason);
  }
});

test("retrospective refuses a changed report before any model call", async () => {
  let calls = 0;
  await assert.rejects(
    recheck("{}", () => calls++),
    /original/,
  );
  assert.equal(calls, 0);
});
