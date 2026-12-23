// Offline checks for an already human-reviewed release, never a patch runner.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { git } from "../src/develop-source.mjs";

const ROOT = join(import.meta.dirname, "..");
const LIMIT = 1024 * 1024;
const tests = ["watch-pr", "retail", "receipts", "follow", "follow-up", "workflow"];

function revision(read) {
  assert.equal(read(["rev-parse", "--show-prefix"], ROOT), "\n");
  assert.equal(read(["-c", "core.fsmonitor=false", "status", "--porcelain=v1",
    "--untracked-files=all", "--ignore-submodules=none"], ROOT), "");
  const head = read(["rev-parse", "--verify", "HEAD"], ROOT);
  assert.match(head, /^[a-f0-9]{40}\n$/);
  return head.trim();
}

// latest writes in place. A clean index says nothing about ignored outputs.
function checkOutputs() {
  const runs = join(ROOT, "runs"), latest = join(runs, "latest");
  for (const path of [runs, latest]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    assert(stat.isDirectory());
  }
  for (const name of readdirSync(latest)) {
    const stat = lstatSync(join(latest, name));
    assert(stat.isFile() && stat.nlink === 1);
  }
}

const positive = n => Number.isSafeInteger(n) && n > 0;

function receipts(text, sha) {
  const { tip, commits, receipts, filesChecked } = JSON.parse(text.split("\n", 1)[0]);
  assert.equal(tip, sha);
  assert([commits, receipts, filesChecked].every(positive));
  assert(commits <= receipts && receipts <= filesChecked);
  return { commits, receipts, filesChecked };
}

function regression(text) {
  // Node's non-colour spec and TAP summary lines.
  const counts = {};
  for (const [, key, value] of text.matchAll(/^(?:ℹ|i|#) (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gm)) {
    assert(!Object.hasOwn(counts, key));
    counts[key] = Number(value);
  }
  assert(positive(counts.tests) && counts.tests >= tests.length);
  assert.equal(counts.pass, counts.tests);
  for (const key of ["fail", "cancelled", "skipped", "todo"]) assert.equal(counts[key], 0);
  return counts;
}

function archives(text, labels) {
  assert.deepEqual([...text.matchAll(/^Archive: (\w+)$/gm)].map(m => m[1]), labels);
  assert.equal(text.match(/^This checks local consistency only\. Review the original artifacts before adoption\.$/gm)?.length, labels.length);
  return { archives: labels.length };
}

function resume(text) {
  assert(text.endsWith("\nPASS\n"));
  const [, stopped, before, final, after] = /^Progress: at kill batches=(\d+) orders=(\d+); final batches=(\d+) orders=(\d+) remaining=0 elapsed=\d+\.\ds$/m.exec(text);
  const killed = Number(stopped), batches = Number(final), orders = Number(after);
  assert([killed, batches, orders].every(positive) && batches > killed);
  assert.equal(Number(before), killed * 512);
  assert.equal(orders, batches * 512);
  return { batchesAtKill: killed, batches, orders, remaining: 0 };
}

function tour(sha) {
  return [
    ["receipts", ["examples/receipts.mjs", sha], text => receipts(text, sha)],
    ["regression", ["--test", "--test-concurrency=2", ...tests.map(t => `test/${t}.test.mjs`)], regression],
    ["archives", ["examples/verify-night.mjs"], text => archives(text, ["79fda4e", "9f4edb5", "1d40d65"])],
    ["latest", ["examples/latest.mjs"], text => {
      assert(text.endsWith("Verified published issue and supplement. Open runs/latest/index.html\n"));
      return {};
    }],
    ["followup", ["examples/follow-up.mjs"], text => {
      assert(text.endsWith("Open runs/follow-up/index.html\n"));
      return archives(text, ["50d7d46"]);
    }],
    ["judge", ["examples/judge.mjs"], resume],
  ];
}

function execute(spawn, args, dir, task) {
  const env = { HOME: dir, TMPDIR: dir, TMP: dir, TEMP: dir, PATH: process.env.PATH ?? "/usr/bin:/bin" };
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
  const result = spawn(process.execPath, args, {
    cwd: ROOT, env, shell: false, stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8", timeout: 300_000, killSignal: "SIGKILL", maxBuffer: LIMIT,
  });
  if (result.error || result.signal || result.status !== 0) {
    task.reason = result.error?.code === "ETIMEDOUT" ? "timeout" :
      result.error?.code === "ENOBUFS" ? "output limit" : result.signal ? "signal" : "command failed";
    throw new Error(task.reason);
  }
  assert(Buffer.byteLength(result.stdout) <= LIMIT && Buffer.byteLength(result.stderr) <= LIMIT);
  return result.stdout.replaceAll("\r\n", "\n");
}

export async function inspect(args = [], { read = git, spawn = spawnSync, log = console.error } = {}) {
  const start = performance.now();
  const receipt = { status: "failed", sha: null, tasks: [] };
  let stage = "checkout", dir;
  try {
    assert.equal(args.length, 0);
    receipt.sha = revision(read);
    assert.equal(read(["rev-parse", "--is-shallow-repository"], ROOT), "false\n");
    checkOutputs();
    stage = "workflow";
    const { runCrew } = await import("../src/workflow.mjs");
    dir = mkdtempSync(join(tmpdir(), "roundtrip-inspection-"));
    const steps = tour(receipt.sha).map(([name, argv, summarize], index) => {
      const task = { name, status: "not run", ms: 0 };
      receipt.tasks.push(task);
      return { name, async run() {
        stage = name;
        assert.equal(task.status, "not run");
        if (index) assert.equal(receipt.tasks[index - 1].status, "passed");
        log(`Checking ${name}...`);
        const began = performance.now();
        task.status = "failed";
        try {
          assert.equal(revision(read), receipt.sha);
          const output = execute(spawn, argv, dir, task);
          task.counts = summarize(output);
          task.status = "passed";
          return { name, counts: task.counts };
        } finally {
          task.ms = Math.round(performance.now() - began);
          log(`${name}: ${task.status} (${task.ms} ms)`);
        }
      } };
    });
    const last = await runCrew({ dir, runId: "inspection", steps });
    assert(receipt.tasks.every(task => task.status === "passed"));
    assert.equal(last?.name, "judge");
    receipt.status = "passed";
  } catch {
    receipt.failedStage = stage;
  } finally {
    try {
      if (dir) rmSync(dir, { recursive: true, force: true });
    } catch {
      receipt.failedStage ??= "cleanup";
    }
    if (receipt.sha) {
      try {
        assert.equal(revision(read), receipt.sha);
      } catch {
        receipt.failedStage ??= "final checkout";
        receipt.checkoutChanged = true;
      }
    }
  }
  receipt.ms = Math.round(performance.now() - start);
  if (receipt.failedStage) {
    receipt.status = "failed";
    log(`Failed at ${receipt.failedStage}. Use a clean reviewed checkout with full history and published evidence, install with npm ci --ignore-scripts, then rerun npm run judge:all without arguments.`);
  }
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const receipt = await inspect(process.argv.slice(2));
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.status !== "passed") process.exitCode = 1;
}
