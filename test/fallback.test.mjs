import test from "node:test";
import assert from "node:assert/strict";
import { createBackupReviewer, createCrew } from "../src/agents.mjs";
import { hourlySnapshot } from "../src/cli.mjs";
import { isBackupModel, requestReviewWithBackup } from "../src/review.mjs";
import { runHourlyReview } from "../src/sweep.mjs";
import { runFinalReview } from "../src/pipeline.mjs";

const SECRET = "sk-test-secret raw provider body";
const totals = { batches: 120, orders: 61440, losses: 70000, remaining: 0 };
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
const noWait = () => {};

// Fake provider: records every input and either answers or throws.
function fake(reply) {
  const calls = [];
  const ask = async (input) => {
    calls.push(input);
    if (typeof reply === "function") return reply();
    return reply;
  };
  return { ask, calls };
}
const failing = (error) =>
  fake(() => {
    throw { ...error, message: SECRET };
  });
const backupOf = (provider, model = "gpt-4o-mini") => ({
  model,
  ask: provider.ask,
});
const assertNoLeak = (value) =>
  assert.doesNotMatch(JSON.stringify(value), /sk-test|raw provider/);

test("backup is opt-in and the model id is strictly validated", () => {
  assert.equal(createBackupReviewer({}), null);
  assert.equal(createBackupReviewer({ OPENAI_API_KEY: "sk-x" }), null);
  for (const model of [
    "GPT-4o",
    "gpt 4o",
    "accounts/fireworks/models/x",
    "https://evil.example",
    "gpt-4o:ft",
    "a".repeat(65),
  ]) {
    assert.equal(isBackupModel(model), false);
    assert.throws(
      () =>
        createBackupReviewer({
          ROUNDTRIP_BACKUP_MODEL: model,
          OPENAI_API_KEY: SECRET,
        }),
      (error) =>
        error.code === "BACKUP_CONFIG" && !error.message.includes(SECRET),
    );
  }
  assert.throws(
    () => createBackupReviewer({ ROUNDTRIP_BACKUP_MODEL: "gpt-4o-mini" }),
    { code: "BACKUP_CONFIG" },
  );
  for (const model of ["gpt-4o-mini", "gpt-4.1-2025-04-14", "o3"])
    assert.equal(isBackupModel(model), true);
});

test("backup uses a separate official OpenAI provider and the same review shaping", async () => {
  const models = [];
  const runs = [];
  let appConfig;
  const backup = createBackupReviewer(
    {
      ROUNDTRIP_BACKUP_MODEL: "gpt-4o-mini",
      OPENAI_API_KEY: "sk-openai",
      FIREWORKS_API_KEY: "fw-key",
    },
    {
      createModel: (config) => (models.push(config), { id: config.id }),
      createApp: (config) => {
        appConfig = config;
        return {
          run: async (agentId, input) => {
            runs.push({ agentId, input });
            return { content: "CONTINUE" };
          },
        };
      },
    },
  );
  assert.deepEqual(models, [
    {
      id: "openai-backup",
      model: "gpt-4o-mini",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-openai",
      retry: false,
    },
  ]);
  assert.deepEqual(
    appConfig.agents.map((agent) => [agent.id, agent.model]),
    [
      ["reviewer", "openai-backup"],
      ["hourly-reviewer", "openai-backup"],
    ],
  );
  assert.equal(backup.model, "gpt-4o-mini");
  const answer = await backup.ask({ phase: "hourly", hour: 1, extra: "x" });
  assert.equal(answer, "CONTINUE");
  assert.deepEqual(runs, [
    { agentId: "hourly-reviewer", input: '{"phase":"hourly","hour":1}' },
  ]);
});

test("backup gets the same summary only after a provider failure", async () => {
  const primary = failing({ status: 402 });
  const backup = fake("CONTINUE");
  const result = await runHourlyReview({
    hour: 3,
    totals,
    hourlyReview: primary.ask,
    backupReview: backupOf(backup),
  });
  assert.deepEqual(result, {
    review: "CONTINUE",
    primaryReason: "payment-required",
    backupModel: "gpt-4o-mini",
    backupAttempts: 1,
  });
  assert.equal(backup.calls.length, 1);
  assert.equal(backup.calls[0], primary.calls[0]);
  const row = hourlySnapshot({
    type: "hourly-review",
    hour: 3,
    ...totals,
    ...result,
  });
  assert.equal(row.backupModel, "gpt-4o-mini");
  assert.equal(row.primaryReason, "payment-required");
  assertNoLeak(row);
});

test("final review accepts a correct backup answer and records the fallback", async () => {
  const primary = failing({ status: 401 });
  const backup = fake("INSPECT_POLICY");
  const final = await runFinalReview(summary, primary.ask, backupOf(backup));
  assert.equal(final.verdict, "needs_review");
  assert.equal(final.reviewerAction, "INSPECT_POLICY");
  assert.equal(final.review.primaryReason, "access-denied");
  assert.equal(final.review.backupModel, "gpt-4o-mini");
  assert.equal(final.review.backupAttempts, 1);
  assert.equal(final.review.reason, undefined);
  assert.equal(backup.calls[0], summary);
  assertNoLeak(final);
});

test("disagreeing or invalid primary answers never reach the backup", async () => {
  for (const answer of ["INVESTIGATE", "maybe", "", undefined]) {
    const backup = fake("CONTINUE");
    const hourly = await runHourlyReview({
      hour: 2,
      totals,
      hourlyReview: fake(answer).ask,
      backupReview: backupOf(backup),
    });
    const final = await runFinalReview(
      summary,
      fake(answer).ask,
      backupOf(backup),
    );
    assert.equal(backup.calls.length, 0);
    assert.equal(hourly.review, "UNCONFIRMED");
    assert.equal(hourly.backupModel, undefined);
    assert.equal(final.reviewerAction, "UNCONFIRMED");
    assert.equal(final.verdict, "blocked");
    assert.equal(final.review.backupModel, undefined);
  }
});

test("a bad backup answer stays unconfirmed and is asked only once", async () => {
  for (const [answer, reason] of [
    ["INVESTIGATE", "inconsistency"],
    ["sure, continue", "invalid-action"],
  ]) {
    const backup = fake(answer);
    const hourly = await runHourlyReview({
      hour: 4,
      totals,
      hourlyReview: failing({ status: 402 }).ask,
      backupReview: backupOf(backup),
    });
    assert.equal(backup.calls.length, 1);
    assert.equal(hourly.review, "UNCONFIRMED");
    assert.equal(hourly.reason, reason);
    assert.equal(hourly.primaryReason, "payment-required");
  }
  const final = await runFinalReview(
    summary,
    failing({ status: 402 }).ask,
    backupOf(fake("CHECK_SONAR")),
  );
  assert.equal(final.reviewerAction, "UNCONFIRMED");
  assert.equal(final.verdict, "blocked");
  assert.equal(final.review.reason, "inconsistency");
});

test("all reviewers failing blocks the final review with safe reasons and attempt counts", async () => {
  const primary = failing({ status: 503 });
  const backup = failing({ status: 429 });
  const waits = [];
  const result = await requestReviewWithBackup(
    primary.ask,
    backupOf(backup),
    summary,
    (ms) => waits.push(ms),
  );
  assert.deepEqual(result, {
    reason: "provider-error",
    attempt: 2,
    trail: {
      primaryReason: "provider-error",
      backupModel: "gpt-4o-mini",
      backupAttempts: 2,
      backupReason: "rate-limited",
    },
  });
  assert.deepEqual(waits, [1000, 1000]);

  const final = await runFinalReview(
    summary,
    failing({ status: 402 }).ask,
    backupOf(failing({ status: 403 })),
  );
  assert.equal(final.verdict, "blocked");
  assert.equal(final.reviewerAction, "UNCONFIRMED");
  assert.equal(final.review.reason, "payment-required");
  assert.equal(final.review.backupReason, "access-denied");
  assertNoLeak(final);

  const hourly = await runHourlyReview({
    hour: 5,
    totals,
    hourlyReview: failing({ status: 402 }).ask,
    backupReview: backupOf(failing({ status: 401 })),
  });
  assert.equal(hourly.review, "UNCONFIRMED");
  assert.equal(hourly.reason, "payment-required");
  assert.equal(hourly.backupReason, "access-denied");
  assertNoLeak(hourly);
});

test("without a valid backup the previous behaviour is unchanged", async () => {
  const invalid = backupOf(fake("CONTINUE"), "bad model");
  for (const backupReview of [undefined, null, invalid]) {
    const result = await runHourlyReview({
      hour: 1,
      totals,
      hourlyReview: failing({ status: 402 }).ask,
      backupReview,
    });
    assert.deepEqual(result, {
      review: "UNCONFIRMED",
      reason: "payment-required",
    });
  }
});

test("hourly snapshots drop unsafe fallback values", () => {
  const row = hourlySnapshot({
    type: "hourly-review",
    hour: 1,
    ...totals,
    review: "UNCONFIRMED",
    reason: "payment-required",
    primaryReason: SECRET,
    backupModel: "gpt-4o\nmini",
    backupAttempts: 3,
    backupReason: SECRET,
  });
  const keys = [
    "primaryReason",
    "backupModel",
    "backupAttempts",
    "backupReason",
  ];
  for (const key of keys) assert.equal(Object.hasOwn(row, key), false);
  assertNoLeak(row);
});

test("Omega makes at most two HTTP 503 attempts per reviewer and can recover on a streamed answer", async (t) => {
  // Keep the actual Omega SDK and both providers. Stub only the HTTP transport.
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ host: new URL(url).hostname, body });
    if (calls.length !== 4)
      return Response.json(
        { error: { message: "unavailable" } },
        { status: 503 },
      );
    const frame = JSON.stringify({
      id: "local",
      object: "chat.completion.chunk",
      model: body.model,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: "CONTINUE" },
          finish_reason: "stop",
        },
      ],
    });
    return new Response("data: " + frame + "\n\ndata: [DONE]\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  const primary = createCrew({ FIREWORKS_API_KEY: "dummy" });
  const backup = createBackupReviewer({
    ROUNDTRIP_BACKUP_MODEL: "gpt-4o-mini",
    OPENAI_API_KEY: "dummy",
  });
  const decision = await requestReviewWithBackup(
    primary.review,
    backup,
    { phase: "hourly", hour: 5, ...totals, privateRow: "omitted" },
    noWait,
  );
  assert.deepEqual(
    calls.map((c) => c.host),
    [
      "api.fireworks.ai",
      "api.fireworks.ai",
      "api.openai.com",
      "api.openai.com",
    ],
  );
  assert.ok(
    calls.every(
      (c) => c.body.stream && !JSON.stringify(c.body).includes("privateRow"),
    ),
  );
  assert.equal(decision.attempt, 2);
  assert.equal(decision.trail.primaryReason, "provider-error");
  assert.equal(decision.trail.backupAttempts, 2);
  assert.equal(decision.output, "CONTINUE");
});
