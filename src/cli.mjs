#!/usr/bin/env node
// Concise Node 24 ESM CLI for the RoundTrip night-shift experiment.
//
//   node src/cli.mjs demo  [--adapter exceljs|json|pandas|all] [--out PATH] [--input PATH] [--pause-before STEP]
//   node src/cli.mjs shift [--adapter exceljs|json|pandas|all] --out PATH [--live] [--input PATH]
//                          [--minutes 370] [--pause-before STEP]
//
// A run directory holds persistent run.json (runId + start time + config),
// original.csv, timestamped events.jsonl, the workflow's own durable state,
// and finally report.html + report.json (written last; its presence means the
// run is complete, in which case a restart changes no files).

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { createBackupReviewer, createCrew, createTirionCrew } from "./agents.mjs";
import { reviewTrail } from "./review.mjs";
import { corpus } from "./corpus.mjs";
import { runCrew } from "./workflow.mjs";
import { buildSteps } from "./pipeline.mjs";
import { sweep, HOURLY_REASONS } from "./sweep.mjs";
import { selectAdapters, artifact } from "./adapters/index.mjs";
import { makeWire } from "./adapters/json.mjs";
import { validateSource } from "./converter.mjs";
import { renderComparison } from "./comparison.mjs";
import { render } from "./report.mjs";
import { renderBriefing } from "./briefing.mjs";

const USAGE = [
  "usage: node src/cli.mjs demo  [--adapter exceljs|json|pandas|all] [--out PATH] [--input PATH] [--pause-before STEP]",
  "       node src/cli.mjs shift [--adapter exceljs|json|pandas|all] --out PATH [--live] [--input PATH]",
  "                              [--minutes 370] [--pause-before STEP]",
].join("\n");

class UsageError extends Error {}

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== "demo" && command !== "shift") {
    throw new UsageError(
      `expected command "demo" or "shift", got ${JSON.stringify(command ?? null)}`,
    );
  }
  const args = {
    command,
    out: undefined,
    adapter: "exceljs",
    live: false,
    input: undefined,
    minutes: 370,
    pauseBefore: undefined,
  };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = () => {
      if (i + 1 >= rest.length || rest[i + 1].startsWith("--"))
        throw new UsageError(`${flag} requires a value`);
      return rest[++i];
    };
    if (flag === "--out") args.out = value();
    else if (flag === "--adapter") args.adapter = value();
    else if (flag === "--live") args.live = true;
    else if (flag === "--input") args.input = value();
    else if (flag === "--minutes") {
      args.minutes = Number(value());
      if (!Number.isFinite(args.minutes) || args.minutes <= 0) {
        throw new UsageError("--minutes must be a positive number");
      }
    } else if (flag === "--pause-before") args.pauseBefore = value();
    else throw new UsageError(`unknown option ${JSON.stringify(flag)}`);
  }
  if (!args.out && command === "demo")
    args.out =
      args.adapter === "exceljs" ? "runs/demo" : "runs/demo-" + args.adapter;
  if (!args.out) throw new UsageError("shift requires --out PATH");
  args.project = process.env.ROUNDTRIP_SONAR_PROJECT || null;
  args.revision = null;
  if (args.project) {
    const git = (...argv) =>
      execFileSync("git", argv, {
        cwd: resolve(import.meta.dirname, ".."),
        encoding: "utf8",
      }).trim();
    if (
      git(
        "status",
        "--porcelain",
        "--",
        "src",
        "package.json",
        "package-lock.json",
        "requirements.txt",
      )
    )
      throw new UsageError("Commit source changes before checking SonarQube.");
    args.revision = git("rev-parse", "HEAD");
  }
  return args;
}

// ------------------------------------------------------- atomic file writing

// save(filename, bufferOrString): atomic write into the run directory.
// Tmp file in the same directory, then rename; crash-safe on POSIX.
function makeSave(dir) {
  return (filename, data) => {
    const file = join(dir, filename);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, data); // Buffer or string
    renameSync(tmp, file);
    return file;
  };
}

function atomicWriteJson(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, "utf8");
  renameSync(tmp, file);
}

function tryReadJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

// -------------------------------------------------------------- pid locking

const lockFile = (dir) => join(dir, "pid.lock");

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM"; // EPERM: alive, owned by another user
  }
}

// Exclusive writer lock with recovery: a lock left by a SIGKILLed process
// (its pid is gone) is stale and gets taken over; a live pid is refused.
function acquireLock(dir) {
  const file = lockFile(dir);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      writeFileSync(
        file,
        `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`,
        { flag: "wx" },
      );
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    const owner = tryReadJson(file);
    const pid = Number(owner?.pid);
    if (
      Number.isInteger(pid) &&
      pid > 0 &&
      pid !== process.pid &&
      pidAlive(pid)
    ) {
      throw new Error(
        `run directory "${dir}" is locked by live process ${pid}; refusing concurrent writers`,
      );
    }
    try {
      unlinkSync(file); // stale or corrupt lock: recover
    } catch {
      /* raced with another recovery; loop and retry */
    }
  }
  throw new Error(`could not acquire the writer lock in "${dir}"`);
}

function releaseLock(dir) {
  const owner = tryReadJson(lockFile(dir));
  if (owner?.pid !== process.pid) return; // never someone else's lock
  try {
    unlinkSync(lockFile(dir));
  } catch {
    /* already gone */
  }
}

// ------------------------------------------------------------------- events

// log(eventObject): append one timestamped line to events.jsonl.
function makeLog(dir) {
  const file = join(dir, "events.jsonl");
  return (event) => {
    appendFileSync(
      file,
      `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`,
      "utf8",
    );
  };
}

// ---------------------------------------------------------- hourly reviews

const RENDERER_EVENT_TAIL = 350;
const HOURLY_REVIEW_ACTIONS = new Set([
  "CONTINUE",
  "INVESTIGATE",
  "UNCONFIRMED",
]);
const HOURLY_REVIEW_REASONS = new Set(Object.values(HOURLY_REASONS));

// Compact, enum-safe snapshot of one hourly-review event for report.json.
// Unknown actions or reasons are normalised instead of passed through, so
// no free text beyond the enums ever reaches the report.
export function hourlySnapshot(event) {
  if (!event || typeof event !== "object" || event.type !== "hourly-review")
    return null;
  const recorded = typeof event.review === "string" ? event.review.trim() : "";
  const review = HOURLY_REVIEW_ACTIONS.has(recorded) ? recorded : "UNCONFIRMED";
  const reason = HOURLY_REVIEW_REASONS.has(event.reason)
    ? event.reason
    : review === recorded
      ? undefined
      : HOURLY_REASONS.INVALID_INPUT;
  const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  const snapshot = {
    ts: typeof event.ts === "string" ? event.ts : null,
    hour: count(event.hour),
    batches: count(event.batches),
    orders: count(event.orders),
    losses: count(event.losses),
    remaining: count(event.remaining),
    review,
  };
  if (reason !== undefined) snapshot.reason = reason;
  if (event.attempts === 2) snapshot.attempts = 2;
  return Object.assign(snapshot, reviewTrail(event));
}

// One pass over events.jsonl after a shift run: the renderer tail stays
// bounded while every hourly-review snapshot is collected, so hours that
// scrolled out of the tail are still reported.
export async function scanEvents(dir, tailLimit = RENDERER_EVENT_TAIL) {
  const file = join(dir, "events.jsonl");
  const tail = [];
  const hourlyReviews = [];
  if (!existsSync(file) || !Number.isSafeInteger(tailLimit) || tailLimit < 0)
    return { tail, hourlyReviews };
  const lines = createInterface({
    input: createReadStream(file, "utf8"),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (!line) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const snapshot = hourlySnapshot(event);
    if (snapshot) hourlyReviews.push(snapshot);
    tail.push(event);
    if (tail.length > tailLimit) tail.shift();
  }
  return { tail, hourlyReviews };
}

// --------------------------------------------------------- persistent state

const stateFile = (dir) => join(dir, "run.json");

// Everything a resume must repeat exactly. --pause-before is deliberately
// excluded: the whole point is to restart without it after a SIGKILL.
const configOf = (args) => ({
  command: args.command,
  adapter: args.adapter,
  project: args.project,
  revision: args.revision,
  input: args.input ?? null,
  live: args.live,
  ...(args.runtime ? { runtime: args.runtime } : {}),
  ...(args.backupModel ? { backupModel: args.backupModel } : {}),
  minutes: args.command === "shift" ? args.minutes : null,
});

function loadOrCreateState(dir, args, csv) {
  const file = stateFile(dir);
  const config = configOf(args);
  if (existsSync(file)) {
    const state = tryReadJson(file);
    if (
      !state ||
      typeof state.runId !== "string" ||
      typeof state.startedAt !== "string"
    ) {
      throw new Error(`unreadable run state in "${file}"; failing closed`);
    }
    if (JSON.stringify(state.config) !== JSON.stringify(config)) {
      throw new Error(
        `run ${state.runId} in "${dir}" was started with different arguments; refusing resume with changed config`,
      );
    }
    const originalFile = join(dir, "original.csv");
    if (
      state.inputDigest !== digest(csv) ||
      (existsSync(originalFile) && readFileSync(originalFile, "utf8") !== csv)
    ) {
      throw new Error(
        `input changed since run ${state.runId} started; refusing resume`,
      );
    }
    return state;
  }
  if (
    [
      "original.csv",
      "report.json",
      "checkpoint.json",
      "completed.json",
      "effects",
      "sweep.json",
    ].some((name) => existsSync(join(dir, name)))
  )
    throw new Error("Missing run state in an existing run directory");
  const state = {
    inputDigest: digest(csv),
    runId: `run-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
    startedAt: new Date().toISOString(),
    config,
  };
  atomicWriteJson(file, state);
  return state;
}

// -------------------------------------------------------------------- steps

// Wrap each step with step-start/step-end events, and pause forever just
// before the named step (only reached when the step actually executes, i.e.
// its effect is not memoized) after emitting PAUSED on stdout.
function wrapSteps(steps, { log, pauseBefore }) {
  const names = steps.map((step) => step.name);
  if (pauseBefore !== undefined && !names.includes(pauseBefore)) {
    throw new UsageError(
      `--pause-before ${JSON.stringify(pauseBefore)} matches no step (steps: ${names.join(", ")})`,
    );
  }
  return steps.map(({ name, run }) => ({
    name,
    run: async (previous) => {
      if (name === pauseBefore) {
        log({ type: "paused", step: name });
        console.log("PAUSED");
        await new Promise(() => setInterval(() => {}, 60_000)); // forever: awaits SIGKILL
      }
      log({ type: "step-start", step: name });
      try {
        const value = await run(previous);
        log({ type: "step-end", step: name });
        return value;
      } catch (error) {
        log({ type: "step-error", step: name, message: error.name });
        throw error;
      }
    },
  }));
}

// --------------------------------------------------------------------- main

const digest = (value) => createHash("sha256").update(value).digest("hex");
function manifest(dir, adapterId, morning = false) {
  const adapters = selectAdapters(adapterId);
  const files = ["original.csv", "proposed-policy.json", "report.html"];
  if (morning) files.push("morning.html");
  for (const adapter of adapters) {
    for (const mode of ["baseline", "control", "repair"])
      files.push(artifact(adapter, mode, adapters.length > 1));
  }
  if (adapters.some((a) => a.id === "json")) files.push("wire.json");
  return Object.fromEntries(
    files.map((name) => [name, digest(readFileSync(join(dir, name)))]),
  );
}
function complete(dir, args, csv) {
  const report = tryReadJson(join(dir, "report.json"));
  const prior = loadOrCreateState(dir, args, csv);
  const completed = tryReadJson(join(dir, "completed.json"));
  const stored = tryReadJson(join(dir, "manifest.json"));
  // Legacy shift runs predate morning.html; only require it when the stored
  // manifest records it or the file exists on disk.
  const morning =
    args.command === "shift" &&
    stored !== null &&
    typeof stored === "object" &&
    !Array.isArray(stored) &&
    (Object.hasOwn(stored, "morning.html") ||
      existsSync(join(dir, "morning.html")));
  let current;
  try {
    current = manifest(dir, args.adapter, morning);
  } catch {
    throw new Error("Corrupt completed run");
  }
  if (
    !report ||
    prior.runId !== report.runId ||
    report.status !== "complete" ||
    report.mode !== (args.live ? "live" : "offline") ||
    JSON.stringify(report.runtime) !== JSON.stringify(args.runtime) ||
    prior.runId !== completed?.runId ||
    Object.keys(completed.value).some(
      (k) => JSON.stringify(completed.value[k]) !== JSON.stringify(report[k]),
    ) ||
    JSON.stringify(stored) !== JSON.stringify(current)
  )
    throw new Error("Corrupt completed run");
  console.log(`run ${report.runId} is already complete (${report.mode})`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // Fail fast on a misconfigured opt-in backup before any work or credits.
  const crew = args.live ? createTirionCrew() : null;
  // Nexus and offline runs omit runtime in both checkpoints and reports.
  args.runtime = crew?.runtime;
  const backup = args.live && !args.runtime ? createBackupReviewer() : null;
  if (backup) args.backupModel = backup.model;
  const adapters = selectAdapters(args.adapter);
  const dir = args.out;
  mkdirSync(dir, { recursive: true });
  const reportFile = join(dir, "report.json");

  const csv = args.input ? readFileSync(args.input, "utf8") : corpus(0, 12);
  if (existsSync(reportFile)) return complete(dir, args, csv);
  acquireLock(dir);
  try {
    if (existsSync(reportFile)) return complete(dir, args, csv);
    const state = loadOrCreateState(dir, args, csv);

    validateSource(csv);
    const save = makeSave(dir);
    if (
      adapters.some((a) => a.id === "json") &&
      !existsSync(join(dir, "wire.json"))
    )
      save("wire.json", makeWire(csv));
    if (!existsSync(join(dir, "original.csv"))) save("original.csv", csv);

    const writeEvent = makeLog(dir);
    const provenance = args.runtime ? { runtime: args.runtime } : {};
    const log = (event) =>
      writeEvent({ ...event, runId: state.runId, ...provenance });
    const base = buildSteps({
      crew,
      adapters,
      csv,
      live: args.live,
      save,
      project: args.project,
      revision: args.revision,
      backup,
    });
    const hourlyReview = args.live
      ? (summary) => (crew ?? createCrew()).review(summary)
      : null;
    const steps =
      args.command === "shift"
        ? [
            ...base.slice(0, -1),
            {
              name: "sweep",
              run: async (previous) => ({
                ...previous,
                shift: await sweep({
                  adapters,
                  dir,
                  minutes: args.minutes,
                  policy: previous.policy,
                  log,
                  hourlyReview,
                  backupReview: backup,
                }),
              }),
            },
            base.at(-1),
          ]
        : base;

    const result = await runCrew({
      dir,
      runId: state.runId,
      steps: wrapSteps(steps, { log, pauseBefore: args.pauseBefore }),
      onEvent: log,
    });

    if (JSON.stringify(result?.runtime) !== JSON.stringify(args.runtime))
      throw new Error("Crew output does not match the run configuration");
    const { tail, hourlyReviews } = await scanEvents(dir);
    const report = {
      ...result,
      revision: args.revision,
      source: args.input ? "provided CSV" : "synthetic CSV",
      ...(args.command === "shift" ? { hourlyReviews } : {}),
      runId: state.runId,
      status: "complete",
      mode: args.live ? "live" : "offline",
      startedAt: state.startedAt,
      endedAt: new Date().toISOString(),
    };
    const renderer =
      args.command === "demo" && args.adapter === "exceljs"
        ? render
        : renderComparison;
    save("report.html", renderer(report, tail));
    const morning = args.command === "shift";
    if (morning) save("morning.html", renderBriefing(report));
    atomicWriteJson(
      join(dir, "manifest.json"),
      manifest(dir, args.adapter, morning),
    );
    save("report.json", `${JSON.stringify(report)}\n`); // last: marks completion
    console.log(
      `complete: run ${report.runId} (${report.mode}) written to ${dir}`,
    );
  } finally {
    releaseLock(dir);
  }
}

// Act as the CLI only when executed directly; tests import the helpers.
const invokedAsCli =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsCli)
  main().catch((error) => {
    if (error instanceof UsageError) {
      console.error(`${USAGE}\n${error.message}`);
      process.exitCode = 2;
    } else {
      console.error(`cli: ${error?.stack ?? error}`);
      process.exitCode = 1;
    }
  });
