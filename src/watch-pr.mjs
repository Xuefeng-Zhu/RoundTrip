import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { develop, options } from "./develop.mjs";
import { checkout, committed, requireValid, text } from "./develop-source.mjs";
import { reviewPullRequest } from "./pr-gate.mjs";
import { runCrew } from "./workflow.mjs";

const repo = "Xuefeng-Zhu/RoundTrip";
const blocked = "blocked_new_head_and_gate_required";
const digest = value => createHash("sha256").update(value).digest("hex");

async function verifyPR({ number, branch, revision }, request) {
  const response = await request(`https://api.github.com/repos/${repo}/pulls/${number}`, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  requireValid(response.ok === true && !response.redirected);
  const pr = await response.json();
  requireValid(pr.number === Number(number) && pr.state === "open" && !pr.merged);
  requireValid(pr.base.repo.full_name === repo && pr.base.ref === "main");
  requireValid(pr.head.repo.full_name === repo && pr.head.ref === branch && pr.head.sha === revision);
}

// Only the read-only poll is replayable. Never journal patch bytes or run a
// repair inside a retried watch step. develop owns the durable repair claim.
async function poll({ number, revision }, review, crew) {
  const dir = mkdtempSync(join(tmpdir(), "roundtrip-watch-"));
  const runId = randomUUID();
  let gate;
  let pending;
  try {
    const result = await crew({ dir, runId, steps: [{
      name: "watch_gate",
      async run(previous) {
        requireValid(previous.runId === runId);
        pending ??= Promise.resolve().then(() => review({ number, revision, attempts: 18 }));
        const answer = await pending;
        requireValid(answer.number === number && answer.revision === revision);
        const ok = answer.status === "OK" && answer.decision === "needs_review";
        requireValid(ok || (answer.status === "ERROR" && answer.decision === "blocked"));
        gate = answer.status;
        return { gate, number, revision };
      },
    }] });
    requireValid(gate && result.gate === gate && result.number === number && result.revision === revision);
    return gate;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function checkPatch(diff, cwd = process.cwd()) {
  const result = spawnSync("/usr/bin/git", ["apply", "--check", "-"], {
    cwd, input: diff, timeout: 15000, killSignal: "SIGKILL", stdio: ["pipe", "ignore", "ignore"],
    env: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "" },
  });
  return !result.error && !result.signal && result.status === 0;
}

// Accept only develop's ordinary text modifications. Reconstruct bytes in
// memory to bind both receipt hashes to the exact files and hunks released.
function changedContent(lines, original) {
  const source = original.split(/(?<=\n)/);
  const output = [];
  let cursor = 0;
  while (lines.length) {
    const header = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(lines.pop());
    requireValid(header);
    const start = Number(header[1]) - 1;
    requireValid(start >= cursor && start <= source.length);
    while (cursor < start) output.push(source[cursor++]);
    while (lines.length && !lines.at(-1).startsWith("@@ ")) {
      const line = lines.pop();
      requireValid(/^[ +\-]/.test(line));
      const partial = lines.at(-1) === "\\ No newline at end of file";
      if (partial) lines.pop();
      const value = line.slice(1) + (partial ? "" : "\n");
      if (line[0] !== "+") requireValid(source[cursor++] === value);
      if (line[0] !== "-") output.push(value);
    }
  }
  return output.join("") + source.slice(cursor).join("");
}

function verifyFiles(diff, files, scope, source) {
  requireValid(Array.isArray(files) && files.length > 0 && files.length <= scope.length);
  const hashes = new Map();
  for (const { file, before, after } of files) {
    requireValid(scope.includes(file) && !hashes.has(file));
    requireValid(before === digest(source.get(file).content));
    requireValid(typeof after === "string" && /^[a-f0-9]{64}$/.test(after));
    hashes.set(file, { file, before, after });
  }
  const sections = diff.split(/^diff --git /m);
  requireValid(sections.shift() === "" && sections.length > 0 && sections.length <= files.length);
  const seen = new Set();
  for (const section of sections) {
    const lines = section.split("\n").reverse();
    requireValid(lines.shift() === "");
    const paths = lines.pop();
    const file = paths.split(" ")[0].slice(2);
    requireValid(hashes.has(file) && !seen.has(file) && paths === `a/${file} b/${file}`);
    seen.add(file);
    requireValid(/^index [a-f0-9]+\.\.[a-f0-9]+ 100(?:644|755)$/.test(lines.pop()));
    requireValid(lines.pop() === `--- a/${file}` && lines.pop() === `+++ b/${file}`);
    const content = changedContent(lines, source.get(file).content);
    requireValid(content.trim() && digest(content) === hashes.get(file).after);
  }
  for (const { file, before, after } of hashes.values()) requireValid(seen.has(file) === (before !== after));
  return [...hashes.values()];
}

function workerReport({ provider, model, attempted, succeeded }) {
  requireValid(provider === "openai_codex" && model === "gpt-6.3-astra");
  requireValid(Number.isSafeInteger(attempted) && attempted > 0 && succeeded === attempted);
  return { provider, model, attempted, succeeded };
}

function verifyRepair({ receipt: repair, diff }, receipt, scope, source) {
  requireValid(repair.number === receipt.number && repair.revision === receipt.revision);
  requireValid(repair.outcome === blocked && repair.gate === "ERROR" && repair.phase === undefined);
  receipt.phase = "validation";
  receipt.validation = "failed";
  receipt.worker = workerReport(repair.worker);
  requireValid(typeof diff === "string" && diff.length > 0 && diff.length <= 8 * 1024 * 1024);
  requireValid(text(Buffer.from(diff), 8 * 1024 * 1024) === diff && repair.patchSha256 === digest(diff));
  receipt.files = verifyFiles(diff, repair.files, scope, source(receipt.revision, scope));
  receipt.patchSha256 = repair.patchSha256;
  return diff;
}

export async function watchPR(args, {
  env = process.env, head = checkout, request = fetch, sleep, crew = runCrew,
  review = reviewPullRequest, repair = develop, source = committed, validate = checkPatch,
} = {}) {
  const receipt = { phase: "options", outcome: "blocked" };
  try {
    const command = ["--repair", ...args];
    const { number, scope } = options(command, env);
    receipt.phase = "checkout";
    const { branch, revision } = head();
    requireValid(typeof revision === "string" && /^[a-f0-9]{40}$/.test(revision));
    const identity = { number, branch, revision };
    const pinned = () => {
      const current = head();
      requireValid(current.branch === branch && current.revision === revision);
      return current;
    };
    const fresh = async () => {
      receipt.phase = "github";
      await verifyPR(identity, request);
      receipt.phase = "fresh_head";
      pinned();
    };
    await fresh();
    Object.assign(receipt, { number, revision, phase: "gate" });
    const gate = input => review({ ...input, request, sleep });
    receipt.gate = await poll(identity, gate, crew);
    await fresh();
    if (receipt.gate === "OK") {
      return { receipt: { ...receipt, phase: "complete", outcome: "needs_human_review" } };
    }

    receipt.phase = "repair";
    const result = await repair(command, { env, head: pinned, request, review: gate });
    pinned();
    const diff = verifyRepair(result, receipt, scope, source);
    requireValid(await validate(diff) === true);
    receipt.validation = "passed";
    await fresh();
    return { receipt: { ...receipt, phase: "complete", outcome: blocked }, diff };
  } catch {
    return { receipt };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { receipt, diff } = await watchPR(process.argv.slice(2));
  process.exitCode = receipt.outcome === "needs_human_review" ? 0 : 1;
  if (diff) process.stdout.write(diff);
  process.stderr.write(`${JSON.stringify(receipt)}\n`);
}
