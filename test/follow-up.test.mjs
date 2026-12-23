import assert from "node:assert/strict";
import test from "node:test";
import { followBundle } from "../examples/follow-up.mjs";
import { processEvent, validateRunIdentity } from "../examples/verify-night.mjs";

function metadata() {
  return {
    digests: {
      "run.json": "1".repeat(64),
      "report.json": "2".repeat(64),
      "events.jsonl.gz": "3".repeat(64),
      "original.html": "4".repeat(64),
      "original.csv":
        "a94ea3e06c0ddb672ec09fada9083c01a905aeb955849550696d628c1293bf88",
      "proposed-policy.json":
        "691daaf259acc406f8946b72b22e79dc245c0e335fc6a7bb477ffef925e4a6cf",
    },
    hourlyActions: Array(6).fill("CONTINUE"),
    hourlyReasons: Array(6).fill("none"),
    verdict: "needs_review",
    reviewerAction: "INSPECT_POLICY",
  };
}

test("edition cannot supply paths, change identity or substitute assets", () => {
  const edition = metadata();
  for (const override of [{ dir: ".." }, { runId: "other" }, { runtime: null }])
    assert.throws(() => followBundle({ ...edition, ...override }));
  for (const name of Object.keys(edition.digests)) {
    const missing = metadata();
    delete missing.digests[name];
    assert.throws(() => followBundle(missing));
  }
  for (const extra of [
    { "../other": "a".repeat(64) },
    { "report.json": "x".repeat(64) },
    { "original.html": ["a".repeat(64)] },
    { "events.jsonl.gz": "a".repeat(63) },
    { "original.csv": "b".repeat(64) },
    { "proposed-policy.json": "c".repeat(64) },
  ]) {
    const invalid = metadata();
    Object.assign(invalid.digests, extra);
    assert.throws(() => followBundle(invalid));
  }
});

test("edition requires six paired review outcomes and a valid decision", () => {
  const edition = metadata();
  assert.throws(() => followBundle({ ...edition, hourlyActions: [] }));
  assert.throws(() => followBundle({ ...edition, hourlyReasons: null }));
  assert.throws(() => followBundle({ ...edition, verdict: "approved" }));
  assert.throws(() => followBundle({ ...edition, reviewerAction: "OFFLINE" }));
  edition.hourlyActions[5] = "APPROVE";
  assert.throws(() => followBundle(edition));
  edition.hourlyActions[5] = "UNCONFIRMED";
  assert.throws(() => followBundle(edition));
  edition.hourlyReasons[5] = "unknown";
  assert.throws(() => followBundle(edition));
  edition.hourlyReasons[5] = "timeout";
  assert.doesNotThrow(() => followBundle(edition));
  edition.hourlyActions[5] = "CONTINUE";
  assert.throws(() => followBundle(edition));
});

const runId = "run-mxzq4xyv-4c5902e1";
const runtime = {
  crew: "tirion",
  providerProfile: "chatgpt",
  model: "gpt-6.3-astra",
};

test("run and report must match the fixed provenance, input and duration", () => {
  const bundle = followBundle(metadata());
  const config = { minutes: 370, runtime };
  const run = { runId, config, inputDigest: bundle.digests["original.csv"] };
  const report = { runId, runtime, shift: { elapsedMs: 22_200_000 } };
  const check = (a, b) => validateRunIdentity(bundle, { ...run, ...a }, { ...report, ...b });
  check();
  assert.throws(() => check({ runId: "other" }, { runId: "other" }), /runId/);
  assert.throws(() => check({ inputDigest: "other" }), /inputDigest/);
  assert.throws(() => check({ config: { runtime, minutes: "370" } }), /minutes/);
  assert.throws(() => check({}, { shift: { elapsedMs: 22_199_999 } }), /elapsedMs/);
  assert.throws(() => check({ config: { ...config, runtime: null } }), /runtime/);
  assert.throws(() => check({}, { runtime: { ...runtime, extra: true } }), /runtime/);
});

test("event identity is checked even before skipping checkpoints", () => {
  const bundle = followBundle(metadata());
  const state = { runId: bundle.runId, runtime: bundle.runtime };
  processEvent({ type: "checkpoint", runId, runtime }, state);
  for (const type of ["checkpoint", "batch", "hourly-review", "completed"]) {
    const event = { type, runId, runtime };
    assert.throws(() => processEvent({ ...event, runId: "other" }, state), /runId/);
    for (const wrong of [
      undefined,
      { ...runtime, crew: "other" },
      { ...runtime, providerProfile: "other" },
      { ...runtime, model: "other" },
      { ...runtime, extra: true },
    ]) {
      assert.throws(() => processEvent({ ...event, runtime: wrong }, state), /runtime/);
    }
  }
  assert.doesNotThrow(() => processEvent({ type: "checkpoint" }, { runId }));
});
