import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCrew } from "../src/workflow.mjs";

const tempDir = () => mkdtempSync(join(tmpdir(), "roundtrip-crew-"));
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const appendLine = (file, value) =>
  appendFileSync(file, `${JSON.stringify(value)}\n`);
const readLines = (file) => {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
};
const count = (lines, predicate) => lines.filter(predicate).length;
const EVENT_TYPES = new Set([
  "started",
  "completed",
  "reused",
  "resumed",
  "checkpoint",
]);

// Child mode: `node test/workflow.test.mjs child <scenario>` runs one crew
// attempt in a fresh process so the parent can kill it mid-step or resume it.
async function runChild(mode) {
  const dir = process.env.CREW_DIR;
  const runId = process.env.CREW_RUN_ID;
  const log = join(dir, "invocations.jsonl");
  const eventsFile = join(dir, "events.jsonl");
  const onEvent = (event) => appendLine(eventsFile, event);
  const research = {
    name: "research",
    run: async (previous) => {
      appendLine(log, { step: "research", previous });
      return { notes: "n1" };
    },
  };
  const steps =
    mode === "hang"
      ? [
          research,
          {
            name: "write",
            run: async () => {
              appendLine(log, { step: "write-start" });
              await new Promise(() => setInterval(() => {}, 1000));
            },
          },
        ]
      : [
          research,
          {
            name: "write",
            run: async (previous) => {
              appendLine(log, { step: "write", previous });
              return { article: "done", from: previous };
            },
          },
        ];
  try {
    const value = await runCrew({ dir, runId, steps, onEvent });
    writeFileSync(join(dir, "result.json"), JSON.stringify({ value }));
    process.exit(0);
  } catch (error) {
    writeFileSync(
      join(dir, "error.json"),
      JSON.stringify({ message: String(error?.message ?? error) }),
    );
    process.exit(1);
  }
}

const childScenario = process.argv[2] === "child" ? process.argv[3] : undefined;

if (childScenario !== undefined) {
  await runChild(childScenario);
} else {
  const testFile = fileURLToPath(import.meta.url);

  function spawnChild(dir, runId, mode) {
    return spawn(process.execPath, [testFile, "child", mode], {
      env: { ...process.env, CREW_DIR: dir, CREW_RUN_ID: runId },
      stdio: ["ignore", "ignore", "inherit"],
    });
  }

  const waitForExit = (child) =>
    new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });

  async function waitFor(predicate, label, childExit) {
    const deadline = Date.now() + 30_000;
    let failure;
    childExit.then(
      ({ code, signal }) => {
        failure = new Error(`child exited while waiting for ${label}: ${signal ?? code}`);
      },
      (error) => {
        failure = error;
      },
    );
    for (;;) {
      if (failure) throw failure;
      if (predicate()) return;
      if (Date.now() > deadline)
        throw new Error(`timed out waiting for ${label}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  test("runs crew steps in order, threading JSON and returning the last value", async () => {
    const dir = tempDir();
    const received = [];
    const events = [];
    const steps = [
      {
        name: "plan",
        run: async (previous) => {
          received.push(previous);
          return { plan: ["x"] };
        },
      },
      {
        name: "draft",
        run: async (previous) => {
          received.push(previous);
          return { draft: `${previous.plan[0]}!` };
        },
      },
      {
        name: "review",
        run: async (previous) => {
          received.push(previous);
          return { ok: true, reviewed: previous };
        },
      },
    ];

    const value = await runCrew({
      dir,
      runId: "run-basic",
      steps,
      onEvent: (event) => events.push(event),
    });

    assert.deepEqual(value, { ok: true, reviewed: { draft: "x!" } });
    assert.deepEqual(received, [
      { runId: "run-basic" },
      { plan: ["x"] },
      { draft: "x!" },
    ]);
    const saved = readJson(join(dir, "checkpoint.json"));
    assert.equal(saved.runId, "run-basic");
    assert.deepEqual(saved.steps, ["plan", "draft", "review"]);
    assert.equal(typeof saved.checkpoint, "object");
    assert.equal(events[0].type, "started");
    assert.equal(events[0].step, "plan");
    assert.equal(events.at(-1).type, "completed");
    assert.equal(events.at(-1).step, "review");
    assert.ok(events.some((event) => event.type === "checkpoint"));
    for (const event of events) {
      assert.ok(
        EVENT_TYPES.has(event.type),
        `unexpected event type ${event.type}`,
      );
      assert.ok(event.step === null || typeof event.step === "string");
    }
    // Events never carry raw step output.
    assert.ok(!JSON.stringify(events).includes("reviewed"));
  });

  test("validates runId, step names/order against the saved run and fails closed on empty state", async () => {
    const dir = tempDir();
    const runId = "run-validate";
    const steps = [
      { name: "a", run: async () => ({ a: 1 }) },
      { name: "b", run: async (previous) => ({ b: previous }) },
    ];
    await runCrew({ dir, runId, steps });

    await assert.rejects(
      runCrew({ dir, runId: "other-run", steps }),
      /does not match/,
    );
    await assert.rejects(
      runCrew({ dir, runId, steps: [steps[1], steps[0]] }),
      /does not match/,
    );
    await assert.rejects(
      runCrew({
        dir,
        runId,
        steps: [
          { name: "a", run: async () => ({}) },
          { name: "c", run: async () => ({}) },
        ],
      }),
      /does not match/,
    );

    const emptyDir = tempDir();
    writeFileSync(
      join(emptyDir, "checkpoint.json"),
      JSON.stringify({ runId: "empty", steps: ["a"], checkpoint: null }),
    );
    await assert.rejects(
      runCrew({
        dir: emptyDir,
        runId: "empty",
        steps: [{ name: "a", run: async () => ({}) }],
      }),
      /empty checkpoint/,
    );
  });

  test("never replays a completed successful run", async () => {
    const dir = tempDir();
    const runId = "run-done";
    let calls = 0;
    const makeSteps = () => [
      {
        name: "a",
        run: async () => {
          calls += 1;
          return { a: calls };
        },
      },
      {
        name: "b",
        run: async (previous) => {
          calls += 1;
          return { b: previous.a + 1 };
        },
      },
    ];

    const first = await runCrew({ dir, runId, steps: makeSteps() });
    assert.deepEqual(first, { b: 2 });
    assert.equal(calls, 2);

    const events = [];
    const second = await runCrew({
      dir,
      runId,
      steps: makeSteps(),
      onEvent: (event) => events.push(event),
    });
    assert.deepEqual(second, first);
    assert.equal(calls, 2, "completed steps must not run again");
    assert.deepEqual(
      events
        .filter((event) => event.type === "reused")
        .map((event) => event.step),
      ["a", "b"],
    );
    assert.equal(events.at(-1).type, "completed");
  });

  test("checks run status and fails closed after a failed run", async () => {
    const dir = tempDir();
    const runId = "run-failed";
    const failing = [
      { name: "a", run: async () => ({ a: 1 }) },
      {
        name: "b",
        run: async () => {
          throw new Error("boom");
        },
      },
    ];
    await assert.rejects(runCrew({ dir, runId, steps: failing }));
    assert.ok(existsSync(join(dir, "failed.json")));

    let ran = 0;
    const retry = [
      {
        name: "a",
        run: async () => {
          ran += 1;
          return { a: 1 };
        },
      },
      {
        name: "b",
        run: async () => {
          ran += 1;
          return { b: 2 };
        },
      },
    ];
    await assert.rejects(
      runCrew({ dir, runId, steps: retry }),
      /previously failed/,
    );
    assert.equal(ran, 0, "a failed run must fail closed");
  });

  test("reuses memoized effects when the checkpoint lags a completed tool (interrupted window)", async () => {
    const dir = tempDir();
    const runId = "run-window";
    const calls = [];
    const steps = [
      {
        name: "a",
        run: async () => {
          calls.push("a");
          return { a: 1 };
        },
      },
      {
        name: "b",
        run: async (previous) => {
          calls.push("b");
          return { b: 2, previous };
        },
      },
    ];
    let staleCheckpoint;
    await runCrew({
      dir,
      runId,
      steps,
      onEvent: (event) => {
        if (event.type === "checkpoint" && event.step === "b") {
          staleCheckpoint = readJson(join(dir, "checkpoint.json"));
        }
      },
    });
    assert.deepEqual(calls, ["a", "b"]);
    assert.ok(staleCheckpoint, "expected the checkpoint taken after step a");

    // A kill after b's effect was memoized but before Omega persisted b's
    // checkpoint leaves the after-a checkpoint beside b's memo.
    writeFileSync(
      join(dir, "checkpoint.json"),
      JSON.stringify(staleCheckpoint),
    );
    rmSync(join(dir, "completed.json"));
    calls.length = 0;

    const events = [];
    const value = await runCrew({
      dir,
      runId,
      steps,
      onEvent: (event) => events.push(event),
    });
    assert.deepEqual(calls, [], "memoized work must not run again");
    assert.deepEqual(value, { b: 2, previous: { a: 1 } });
    assert.ok(events.some((event) => event.type === "resumed"));
    assert.ok(
      events.some((event) => event.type === "reused" && event.step === "b"),
    );
  });

  test("kills a child mid-step and resumes in a fresh process without repeating completed work", async () => {
    const dir = tempDir();
    const runId = "run-kill-resume";
    const log = join(dir, "invocations.jsonl");
    const eventsFile = join(dir, "events.jsonl");

    const first = spawnChild(dir, runId, "hang");
    const firstExit = waitForExit(first);
    let killed;
    try {
      await waitFor(
        () => readLines(log).some((line) => line.step === "write-start"),
        "write step to start",
        firstExit,
      );
    } finally {
      if (first.pid && first.exitCode === null && first.signalCode === null)
        first.kill("SIGKILL");
      killed = await firstExit;
    }
    assert.equal(killed.signal, "SIGKILL");

    assert.equal(
      count(readLines(log), (line) => line.step === "research"),
      1,
    );
    assert.equal(existsSync(join(dir, "completed.json")), false);
    assert.equal(existsSync(join(dir, "failed.json")), false);
    const saved = readJson(join(dir, "checkpoint.json"));
    assert.equal(saved.runId, runId);
    assert.deepEqual(saved.steps, ["research", "write"]);

    const second = spawnChild(dir, runId, "finish");
    const secondExit = await waitForExit(second);
    assert.equal(secondExit.code, 0, "resume process should succeed");

    const lines = readLines(log);
    assert.equal(
      count(lines, (line) => line.step === "research"),
      1,
      "completed step must not run again after resume",
    );
    assert.equal(
      count(lines, (line) => line.step === "write-start"),
      1,
    );
    assert.equal(
      count(lines, (line) => line.step === "write"),
      1,
    );
    assert.deepEqual(
      lines.find((line) => line.step === "research").previous,
      { runId },
      "first step receives { runId }",
    );
    assert.deepEqual(lines.find((line) => line.step === "write").previous, {
      notes: "n1",
    });

    assert.deepEqual(readJson(join(dir, "result.json")).value, {
      article: "done",
      from: { notes: "n1" },
    });

    const events = readLines(eventsFile);
    assert.equal(
      count(events, (event) => event.type === "started"),
      1,
    );
    assert.equal(
      count(events, (event) => event.type === "completed"),
      1,
    );
    const resumed = events.find((event) => event.type === "resumed");
    assert.ok(resumed, "resume should emit a resumed event");
    assert.equal(resumed.step, "write");
    assert.ok(
      !JSON.stringify(events).includes("notes"),
      "events must not carry raw output",
    );
    assert.ok(
      !JSON.stringify(events).includes("article"),
      "events must not carry raw output",
    );
  });
}
