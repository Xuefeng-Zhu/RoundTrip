#!/usr/bin/env node
// Judge check: a real mid-sweep hard stop and resume, offline, ExcelJS only.
//
//   node examples/judge.mjs
//
// Starts `node src/cli.mjs shift` in a fresh runs/judge-* directory, waits
// until the sweep has committed progress to disk, SIGKILLs that worker (and
// nothing else), resumes the same directory and asserts that the run ID,
// resume point, batch seeds and progress all carry over and that no
// completed step runs again. The run directory is kept for inspection.
// No network, secrets or live providers: no --live, no SonarQube project,
// and the child processes get a minimal environment without credentials.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import ExcelJS from "exceljs";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "src", "cli.mjs");
const MINUTES = 0.15; // sweep budget; leaves headroom to kill mid-sweep on slow machines
const SWEEP_MS = MINUTES * 60_000;
const BATCH_SIZE = 512;
const START_SEED = 1000;
const STEPS = ["scan", "scout", "repair", "verify", "sweep", "review"];
const PROGRESS_TIMEOUT_MS = 180_000; // first committed batch
const RUN_TIMEOUT_MS = 300_000; // any single CLI invocation
const EXIT_TIMEOUT_MS = 30_000; // worker exit after SIGKILL
const POLL_MS = 50; // condition polling interval, not a fixed wait

// Only what Node needs to start; no API keys or tokens reach the children.
const ENV = Object.fromEntries(
  Object.entries({
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    SYSTEMROOT: process.env.SYSTEMROOT,
    ROUNDTRIP_SONAR_PROJECT: "",
  }).filter(([, value]) => value !== undefined),
);

// ------------------------------------------------------------ child processes

const children = new Set();

const isRunning = (child) =>
  child.exitCode === null && child.signalCode === null;

function stop(child) {
  if (isRunning(child)) child.kill("SIGKILL");
}

function stopAll() {
  for (const child of children) stop(child);
}

process.on("exit", stopAll);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => {
    stopAll();
    console.error(`JUDGE ABORTED by ${signal}`);
    process.exit(1);
  });
}

// Spawn the CLI directly (no shell) and collect its output.
function startCli(args) {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    env: ENV,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => {
    child.once("error", (error) => {
      children.delete(child);
      resolve({ code: null, signal: null, stdout, stderr, error });
    });
    child.once("close", (code, signal) => {
      children.delete(child);
      resolve({ code, signal, stdout, stderr });
    });
  });
  return { child, exited };
}

async function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${ms} ms waiting for ${label}`)),
      ms,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Run the CLI to completion within RUN_TIMEOUT_MS; it is killed otherwise.
async function runCli(args, label) {
  const { child, exited } = startCli(args);
  try {
    const result = await withTimeout(exited, RUN_TIMEOUT_MS, label);
    assert.ok(!result.error, `${label}: could not start (${result.error})`);
    return result;
  } finally {
    stop(child);
  }
}

// Poll a condition until it returns a value, the worker dies, or the deadline.
async function waitFor(label, condition, worker, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = condition();
    if (value) return value;
    assert.ok(
      isRunning(worker),
      `worker exited (code ${worker.exitCode}, signal ${worker.signalCode}) before ${label}`,
    );
    assert.ok(
      performance.now() < deadline,
      `timed out after ${timeoutMs} ms waiting for ${label}`,
    );
    await delay(POLL_MS);
  }
}

// ------------------------------------------------------------------ run files

function freshRunDir() {
  const runs = join(ROOT, "runs");
  mkdirSync(runs, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = join(runs, `judge-${stamp}-${randomUUID().slice(0, 8)}`);
  mkdirSync(dir); // throws if it exists: never reuse a directory
  return dir;
}

const readJson = (dir, name) =>
  JSON.parse(readFileSync(join(dir, name), "utf8"));

function tryReadJson(dir, name) {
  try {
    return readJson(dir, name);
  } catch {
    return undefined; // missing or not yet written
  }
}

// Parse events.jsonl. While the worker is live its last line may still be
// in flight, so polling may skip an unterminated tail; final reads may not.
function readEvents(dir, { allowPartialTail = false } = {}) {
  const file = join(dir, "events.jsonl");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n");
  const tail = lines.pop();
  assert.ok(
    tail === "" || allowPartialTail,
    "events.jsonl ends with an incomplete line",
  );
  return lines.filter(Boolean).map((line) => JSON.parse(line));
}

const ofType = (events, type) => events.filter((event) => event.type === type);
const seedsOf = (events) => ofType(events, "batch").map((event) => event.seed);
const stepsOf = (events, type) => ofType(events, type).map((e) => e.step);
const seedRange = (start, count) =>
  Array.from({ length: count }, (_, i) => start + i);
const sweepEnded = (events) => stepsOf(events, "step-end").includes("sweep");

// The sweep cursor is on disk and its batch is in the event log.
function committedProgress(dir) {
  const cursor = tryReadJson(dir, "sweep.json");
  if (!(cursor?.batches >= 1)) return null;
  const events = readEvents(dir, { allowPartialTail: true });
  return seedsOf(events).length >= 1 ? cursor : null;
}

function assertMidSweep(dir, events) {
  assert.ok(
    stepsOf(events, "step-start").includes("sweep"),
    "the sweep step never started",
  );
  assert.ok(
    !sweepEnded(events) && !existsSync(join(dir, "report.json")),
    `the sweep finished before the hard stop; raise MINUTES (${MINUTES}) for this machine`,
  );
}

// ----------------------------------------------------------------- the phases

async function hardStop(dir, args) {
  console.log(
    "Starting the shift worker and waiting for committed sweep progress...",
  );
  const worker = startCli(args);
  const committed = await waitFor(
    "committed sweep progress",
    () => committedProgress(dir),
    worker.child,
    PROGRESS_TIMEOUT_MS,
  );
  const run = readJson(dir, "run.json");
  assert.equal(
    readJson(dir, "pid.lock").pid,
    worker.child.pid,
    "the writer lock must belong to our worker",
  );

  const rival = await runCli(args, "concurrent writer");
  assert.notEqual(rival.code, 0, "a concurrent writer must be refused");
  assert.match(rival.stderr, /locked by live process/);

  assertMidSweep(dir, readEvents(dir, { allowPartialTail: true }));
  assert.ok(isRunning(worker.child), "worker exited before the hard stop");
  worker.child.kill("SIGKILL");
  const killed = await withTimeout(
    worker.exited,
    EXIT_TIMEOUT_MS,
    "the worker to exit after SIGKILL",
  );
  assert.equal(killed.signal, "SIGKILL", "worker must die by SIGKILL");

  const events = readEvents(dir);
  assertMidSweep(dir, events);
  const cursor = readJson(dir, "sweep.json");
  assert.ok(
    cursor.batches >= committed.batches,
    "committed progress went backwards",
  );
  assert.equal(cursor.nextSeed, START_SEED + cursor.batches);
  assert.equal(cursor.orders, cursor.batches * BATCH_SIZE);
  assert.ok(
    cursor.elapsedMs < SWEEP_MS,
    `the sweep budget was used up before the hard stop; raise MINUTES (${MINUTES}) for this machine`,
  );

  const seeds = seedsOf(events);
  assert.deepEqual(
    seeds,
    seedRange(START_SEED, seeds.length),
    "pre-kill seeds",
  );
  // The cursor is written just before its batch event, so a kill can land
  // between the two: at most one committed batch is missing from the log.
  assert.ok(
    [0, 1].includes(cursor.batches - seeds.length),
    `sweep.json has ${cursor.batches} batches but the log has ${seeds.length}`,
  );

  const next = readJson(dir, "checkpoint.json").checkpoint?.nextNodeIds ?? [];
  assert.ok(next.includes("sweep"), `workflow checkpoint resumes at ${next}`);
  for (const step of STEPS.slice(0, 4))
    assert.ok(
      existsSync(join(dir, "effects", `${step}.json`)),
      `${step} effect missing`,
    );
  assert.ok(
    !existsSync(join(dir, "effects", "sweep.json")),
    "sweep effect must not exist yet",
  );

  console.log(
    `SIGKILLed worker pid ${worker.child.pid} mid-sweep after ${cursor.batches} committed batches.`,
  );
  return { run, cursor, events, pid: worker.child.pid };
}

async function resume(dir, args, before) {
  console.log("Resuming the same run directory...");
  const result = await runCli(args, "resume");
  assert.equal(result.code, 0, `resume failed:\n${result.stderr}`);
  assert.ok(
    result.stdout.includes(`complete: run ${before.run.runId}`),
    `unexpected resume output:\n${result.stdout}`,
  );
  assert.ok(!existsSync(join(dir, "pid.lock")), "resume must release the lock");
}

function verifyRun(dir, before) {
  const { run, cursor } = before;
  const runId = run.runId;
  assert.deepEqual(readJson(dir, "run.json"), run, "run.json changed");
  assert.equal(run.config.adapter, "exceljs");
  assert.equal(run.config.live, false);
  assert.equal(run.config.project, null);

  const report = readJson(dir, "report.json");
  assert.equal(report.runId, runId, "report run ID");
  assert.equal(report.status, "complete");
  assert.equal(report.mode, "offline");
  assert.equal(report.gate?.status, "UNCHECKED");
  assert.deepEqual(
    report.pipelines.map((p) => p.id),
    ["exceljs"],
  );

  const events = readEvents(dir);
  assert.deepEqual(
    events.slice(0, before.events.length),
    before.events,
    "event log was rewritten",
  );
  assert.ok(
    events.every((e) => e.runId === runId),
    "every event must carry the run ID",
  );
  const after = events.slice(before.events.length);

  const resumed = ofType(events, "resumed");
  assert.equal(resumed.length, 1, "exactly one resume");
  assert.equal(resumed[0].step, "sweep", "resume point");
  assert.equal(after[0]?.type, "resumed", "the resume happens after the kill");
  assert.deepEqual(stepsOf(events, "step-start"), [
    ...STEPS.slice(0, 5),
    "sweep",
    "review",
  ]);
  assert.deepEqual(stepsOf(events, "step-end"), STEPS);
  assert.deepEqual(
    stepsOf(after, "step-start"),
    ["sweep", "review"],
    "completed steps repeated",
  );
  assert.equal(ofType(events, "step-error").length, 0, "step errors");

  const shift = report.shift;
  const postSeeds = seedsOf(after);
  assert.ok(shift.batches > cursor.batches, "the resume made no progress");
  assert.deepEqual(
    postSeeds,
    seedRange(cursor.nextSeed, shift.batches - cursor.batches),
    "post-resume seeds must continue at the cursor",
  );
  const seeds = seedsOf(events);
  assert.equal(seeds.length, new Set(seeds).size, "batch seeds repeated");
  assert.equal(shift.orders, shift.batches * BATCH_SIZE);
  assert.equal(shift.remaining, 0);
  assert.ok(
    shift.elapsedMs >= SWEEP_MS,
    `sweep elapsed ${shift.elapsedMs} ms < ${SWEEP_MS} ms`,
  );
  assert.ok(shift.elapsedMs >= cursor.elapsedMs, "sweep time went backwards");
  assert.deepEqual(Object.keys(shift.perAdapter), ["exceljs"]);

  const html = readFileSync(join(dir, "report.html"), "utf8");
  assert.match(html, /Morning report/);
  assert.match(html, /ExcelJS audit/);
  assert.ok(existsSync(join(dir, "morning.html")), "morning.html missing");
  return { report, seeds, postSeeds };
}

async function verifyWorkbook(dir, orders) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(join(dir, "repaired.xlsx"));
  const sheet = workbook.worksheets[0];
  assert.ok(sheet, "repaired.xlsx has no worksheet");
  assert.equal(sheet.actualRowCount, orders + 1, "repaired.xlsx row count");
  for (let row = 2; row <= orders + 1; row++) {
    const [id, zip, amount] = sheet.getRow(row).values.slice(1);
    assert.equal(typeof id, "string", `repaired.xlsx row ${row} order_id`);
    assert.equal(typeof zip, "string", `repaired.xlsx row ${row} zip`);
    assert.equal(typeof amount, "number", `repaired.xlsx row ${row} amount`);
  }
}

async function verifyIdempotent(dir, args) {
  const files = ["events.jsonl", "report.json"];
  const snapshot = files.map((name) => readFileSync(join(dir, name)));
  const again = await runCli(args, "rerun of the completed run");
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /already complete/);
  files.forEach((name, i) =>
    assert.ok(
      snapshot[i].equals(readFileSync(join(dir, name))),
      `${name} changed on rerun`,
    ),
  );
}

// ----------------------------------------------------------------------- main

let runDir;
const show = (file) => relative(process.cwd(), file) || ".";

async function main() {
  assert.equal(
    process.argv.length,
    2,
    "usage: node examples/judge.mjs (no arguments)",
  );
  console.log(
    "RoundTrip judge: mid-sweep hard stop and resume (offline, ExcelJS only)",
  );
  runDir = freshRunDir();
  console.log(`Run directory: ${show(runDir)}`);
  const args = [
    "shift",
    "--adapter",
    "exceljs",
    "--out",
    runDir,
    "--minutes",
    String(MINUTES),
  ];

  const before = await hardStop(runDir, args);
  await resume(runDir, args, before);
  const { report, seeds, postSeeds } = verifyRun(runDir, before);
  await verifyWorkbook(runDir, report.after.orders);
  await verifyIdempotent(runDir, args);

  const { cursor } = before;
  const first = postSeeds[0];
  console.log(
    `Concurrent writer refused while worker pid ${before.pid} was live.`,
  );
  console.log(
    `Run ID: ${report.runId} (same before the kill, after the resume and in the report)`,
  );
  console.log(
    "Resume point: sweep (workflow checkpoint and the single resumed event)",
  );
  console.log(
    "Completed steps not repeated: scan, scout, repair, verify each started once",
  );
  console.log(
    `Batch seeds: ${seeds.length} logged, all unique; resume continued at seed ${first} (${START_SEED}+${cursor.batches})`,
  );
  console.log(
    `Progress: at kill batches=${cursor.batches} orders=${cursor.orders}; final batches=${report.shift.batches} orders=${report.shift.orders} remaining=${report.shift.remaining} elapsed=${(report.shift.elapsedMs / 1000).toFixed(1)}s`,
  );
  console.log(`Event log: ${show(join(runDir, "events.jsonl"))}`);
  console.log(`Report: ${show(join(runDir, "report.html"))}`);
  console.log(`Report JSON: ${show(join(runDir, "report.json"))}`);
  console.log(`Morning briefing: ${show(join(runDir, "morning.html"))}`);
  console.log("PASS");
}

main().catch((error) => {
  stopAll();
  console.error(`JUDGE FAILED: ${error?.message ?? error}`);
  if (error?.stack) console.error(error.stack);
  if (runDir)
    console.error(`Run directory kept for inspection: ${show(runDir)}`);
  process.exitCode = 1;
});
