import test from "node:test";
import assert from "node:assert/strict";
import { createCrew } from "../src/agents.mjs";
import { HOURLY_REASONS, runHourlyReview } from "../src/sweep.mjs";

const healthyTotals = {
  batches: 5294,
  orders: 2710528,
  losses: 2842116,
  remaining: 0,
};

function fakeCrew() {
  let config;
  const calls = [];
  const crew = createCrew(
    { FIREWORKS_API_KEY: "test" },
    {
      createModel: (options) => ({ options }),
      createApp: (omegaConfig) => {
        config = omegaConfig;
        return {
          run: async (agentId, prompt) => {
            calls.push({ agentId, input: JSON.parse(prompt) });
            return {
              content:
                agentId === "hourly-reviewer" ? "CONTINUE" : "CHECK_SONAR",
            };
          },
        };
      },
    },
  );
  return { crew, config, calls };
}

test("hourly agent has its own id and prompt, and review routes by phase", async () => {
  const { crew, config, calls } = fakeCrew();
  const ids = config.agents.map((agent) => agent.id);
  assert.equal(new Set(ids).size, ids.length);
  const hourly = config.agents.find((agent) => agent.id === "hourly-reviewer");
  const final = config.agents.find((agent) => agent.id === "reviewer");
  assert.ok(hourly, "expected a dedicated hourly reviewer agent");
  assert.ok(final, "expected the final reviewer agent");
  assert.notEqual(hourly.instructions, final.instructions);
  assert.match(hourly.instructions, /CONTINUE/);
  assert.match(hourly.instructions, /INVESTIGATE/);
  assert.doesNotMatch(hourly.instructions, /CHECK_SONAR|INSPECT_POLICY|sonar/i);
  assert.match(final.instructions, /CHECK_SONAR/);
  assert.match(final.instructions, /INSPECT_POLICY/);

  const hourlySummary = {
    phase: "hourly",
    hour: 2,
    batches: 5294,
    orders: 2710528,
    losses: 2842116,
    remaining: 0,
    lossesMeaning: "Baseline ID losses summed across adapters",
    remainingMeaning: "Repaired discrepancies",
    sonar: "Pending",
    baseline: { findings: [] },
    repaired: { findings: [] },
    allTextNegativeControl: { expected: 1, observed: 1 },
    shift: { remaining: 0 },
  };
  assert.equal(await crew.review(hourlySummary), "CONTINUE");
  assert.equal(calls[0].agentId, "hourly-reviewer");
  assert.deepEqual(
    Object.keys(calls[0].input).sort(),
    [
      "batches",
      "hour",
      "losses",
      "lossesMeaning",
      "orders",
      "phase",
      "remaining",
      "remainingMeaning",
    ].sort(),
  );
  assert.equal(calls[0].input.sonar, undefined);
  assert.equal(calls[0].input.baseline, undefined);
  assert.equal(calls[0].input.repaired, undefined);
  assert.equal(calls[0].input.allTextNegativeControl, undefined);
  assert.equal(calls[0].input.shift, undefined);

  const finalSummary = {
    phase: "final",
    baseline: { findings: [] },
    repaired: { findings: [] },
    allTextNegativeControl: { expected: 12, observed: 12 },
    sonar: "Pending",
    shift: { remaining: 0 },
  };
  assert.equal(await crew.review(finalSummary), "CHECK_SONAR");
  assert.equal(calls[1].agentId, "reviewer");
  assert.deepEqual(calls[1].input, finalSummary);
});

test("hourly input is aggregate and losses may exceed orders", async () => {
  let received;
  const result = await runHourlyReview({
    hour: 1,
    totals: healthyTotals,
    hourlyReview: async (input) => {
      received = input;
      return "CONTINUE";
    },
  });
  assert.deepEqual(result, { review: "CONTINUE" });
  assert.deepEqual(
    Object.keys(received).sort(),
    [
      "batches",
      "hour",
      "losses",
      "lossesMeaning",
      "orders",
      "phase",
      "remaining",
      "remainingMeaning",
    ].sort(),
  );
  assert.equal(received.phase, "hourly");
  assert.equal(received.hour, 1);
  assert.ok(received.losses > received.orders);
  assert.equal(received.remaining, 0);
  assert.match(received.lossesMeaning, /expected/i);
  assert.match(received.lossesMeaning, /exceed orders/i);
  assert.match(received.remainingMeaning, /positive remaining/i);
  assert.match(received.remainingMeaning, /INVESTIGATE/);
  assert.match(received.remainingMeaning, /CONTINUE/);
  assert.equal("sonar" in received, false);
  assert.equal("baseline" in received, false);
});

test("hourly accepts INVESTIGATE when remaining is positive", async () => {
  const result = await runHourlyReview({
    hour: 1,
    totals: { ...healthyTotals, remaining: 3 },
    hourlyReview: async () => "INVESTIGATE",
  });
  assert.deepEqual(result, { review: "INVESTIGATE" });
});

test("hourly outage or missing reviewer is UNCONFIRMED and unavailable", async () => {
  let called = 0;
  const failed = await runHourlyReview({
    hour: 1,
    totals: healthyTotals,
    hourlyReview: async () => {
      called += 1;
      throw new Error("raw upstream error");
    },
  });
  assert.equal(called, 1);
  assert.deepEqual(failed, {
    review: "UNCONFIRMED",
    reason: HOURLY_REASONS.UNAVAILABLE,
  });
  assert.ok(!JSON.stringify(failed).includes("raw upstream error"));
  assert.deepEqual(
    await runHourlyReview({
      hour: 1,
      totals: healthyTotals,
      hourlyReview: null,
    }),
    { review: "UNCONFIRMED", reason: HOURLY_REASONS.UNAVAILABLE },
  );
});

test("hourly rejects final-only or wrong-phase actions", async () => {
  for (const action of ["CHECK_SONAR", "INSPECT_POLICY"]) {
    const result = await runHourlyReview({
      hour: 1,
      totals: healthyTotals,
      hourlyReview: async () => action,
    });
    assert.deepEqual(result, {
      review: "UNCONFIRMED",
      reason: HOURLY_REASONS.INVALID_ACTION,
    });
  }
});

test("hourly rejects actions that contradict remaining", async () => {
  const healthy = await runHourlyReview({
    hour: 1,
    totals: healthyTotals,
    hourlyReview: async () => "INVESTIGATE",
  });
  assert.deepEqual(healthy, {
    review: "UNCONFIRMED",
    reason: HOURLY_REASONS.INCONSISTENCY,
  });

  const regressed = await runHourlyReview({
    hour: 1,
    totals: { ...healthyTotals, remaining: 5 },
    hourlyReview: async () => "CONTINUE",
  });
  assert.deepEqual(regressed, {
    review: "UNCONFIRMED",
    reason: HOURLY_REASONS.INCONSISTENCY,
  });
});

test("hourly rejects malformed or non-string outputs without confirming", async () => {
  for (const output of [
    "",
    "   ",
    "CONTINUE.",
    "continue",
    "I choose CONTINUE",
    "CONTINUE INVESTIGATE",
    "```CONTINUE```",
    null,
    undefined,
    42,
    { action: "CONTINUE" },
    ["CONTINUE"],
  ]) {
    let called = 0;
    const result = await runHourlyReview({
      hour: 1,
      totals: healthyTotals,
      hourlyReview: async () => {
        called += 1;
        return output;
      },
    });
    assert.equal(called, 1);
    assert.deepEqual(result, {
      review: "UNCONFIRMED",
      reason: HOURLY_REASONS.INVALID_ACTION,
    });
  }
});

test("hourly rejects invalid aggregate input before calling the model", async () => {
  let called = 0;
  const result = await runHourlyReview({
    hour: 1,
    totals: { ...healthyTotals, remaining: -1 },
    hourlyReview: async () => {
      called += 1;
      return "CONTINUE";
    },
  });
  assert.equal(called, 0);
  assert.deepEqual(result, {
    review: "UNCONFIRMED",
    reason: HOURLY_REASONS.INVALID_INPUT,
  });
});
