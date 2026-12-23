import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { develop } from "../src/develop.mjs";
import { materialize } from "../src/develop-source.mjs";
import { reviewPullRequest } from "../src/pr-gate.mjs";
import { checkPatch, watchPR } from "../src/watch-pr.mjs";

const revision = "a".repeat(40);
const branch = "feature/watch";
const file = "src/example.mjs";
const args = ["7", file];
const repo = { full_name: "Xuefeng-Zhu/RoundTrip" };
const pr = { number: 7, state: "open", base: { ref: "main", repo }, head: { ref: branch, sha: revision, repo } };
const error = { number: "7", revision, status: "ERROR", decision: "blocked" };
const worker = { provider: "openai_codex", model: "gpt-6.3-astra", attempted: 1, succeeded: 1 };
const json = body => ({ ok: true, json: async () => body });
const sha = value => createHash("sha256").update(value).digest("hex");
function lineDiff(path, before, after) {
  const blob = line => createHash("sha1").update(`blob ${Buffer.byteLength(line) + 1}\0${line}\n`).digest("hex").slice(0, 7);
  return `diff --git a/${path} b/${path}
index ${blob(before)}..${blob(after)} 100644
--- a/${path}
+++ b/${path}
@@ -1 +1 @@
-${before}
+${after}
`;
}
const diff = lineDiff(file, "old", "next");

function patch(value = diff) {
  return { diff: value, receipt: {
    number: "7", revision, gate: "ERROR", outcome: "blocked_new_head_and_gate_required",
    files: [{ file, before: sha("old\n"), after: sha("next\n"), extra: "private" }],
    worker: { ...worker, output: "private" }, patchSha256: sha(value),
  } };
}

function fixture() {
  const requests = [];
  const repairs = [];
  return {
    env: {}, requests, repairs, head: () => ({ branch, revision }),
    request(url, opts) { requests.push({ url, opts }); return json(pr); },
    crew: ({ steps, runId }) => steps[0].run({ runId }),
    review: () => error,
    repair(command) { repairs.push(command); return patch(); },
    source: () => new Map([[file, { content: "old\n", mode: "100644" }]]),
    validate: () => true,
  };
}

function denied(result) {
  assert.equal(result.diff, undefined);
  assert.equal(result.receipt.outcome, "blocked");
  assert.doesNotMatch(JSON.stringify(result), /private/);
}

test("exact OK requests human review without repair; public identity checked twice", async () => {
  const f = fixture();
  const result = await watchPR(args, { ...f, review: () => ({ ...error, status: "OK", decision: "needs_review" }) });
  assert.deepEqual(result.receipt, { number: "7", revision, gate: "OK", phase: "complete", outcome: "needs_human_review" });
  assert.equal(result.diff, undefined);
  assert.deepEqual(f.repairs, []);
  assert.equal(f.requests.length, 2);
  for (const { url, opts } of f.requests) {
    assert.equal(url, "https://api.github.com/repos/Xuefeng-Zhu/RoundTrip/pulls/7");
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers, undefined);
    assert.ok(opts.signal instanceof AbortSignal);
  }
});

test("pending then ERROR uses real gate, develop rechecks, claim and non-mutating git check", async t => {
  const f = fixture();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roundtrip-watch-test-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "checkout");
  materialize(cwd, f.source());
  let polls = 0;
  let builds = 0;
  const waits = [];
  const project = "Xuefeng-Zhu_RoundTrip";
  const deps = { ...f, review: reviewPullRequest, sleep: ms => waits.push(ms),
    request(url) {
      if (url.startsWith("https://api.github.com/")) return json(pr);
      if (url.includes("/issues/search")) return json({ issues: [
        { project, component: `${project}:${file}`, rule: "javascript:S123", line: 1 },
      ] });
      polls++;
      return json({ pullRequests: polls === 1 ? [] : [{ key: "7", base: "main", commit: { sha: revision },
        status: { qualityGateStatus: "ERROR" } }] });
    },
    repair(command, options) {
      f.repairs.push(command);
      return develop(command, { ...options, crew: f.crew, source: f.source, temp: home, runGit: () => home,
        worker(dir) { builds++; writeFileSync(join(dir, file), "next\n"); return worker; },
      });
    },
    validate: value => checkPatch(value, cwd),
  };
  const result = await watchPR(args, deps);
  assert.equal(result.receipt.outcome, "blocked_new_head_and_gate_required");
  assert.equal(result.receipt.validation, "passed");
  assert.equal(result.receipt.patchSha256, sha(result.diff));
  assert.equal(result.receipt.gate, "ERROR");
  assert.deepEqual(result.receipt.worker, worker);
  assert.equal(result.receipt.files[0].after, sha("next\n"));
  assert.deepEqual(f.repairs, [["--repair", ...args]]);
  assert.equal(polls, 4);
  assert.deepEqual(waits, [20000]);
  assert.equal(readFileSync(join(cwd, file), "utf8"), "old\n");
  assert.equal(checkPatch(diff.replace("-old", "-wrong"), cwd), false);
  denied(await watchPR(args, deps));
  assert.equal(builds, 1);
});

test("develop validates two distant hunks and a second script without a final newline", async t => {
  const f = fixture();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roundtrip-watch-test-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "checkout");
  const second = "src/second.js";
  const middle = Array.from({ length: 12 }, (_, i) => `// line ${i}\n`).join("");
  const original = `export const a = 1;\n${middle}export const b = 2;\n`;
  const updated = `export const a = 3;\n${middle}export const b = 4;\n`;
  const tail = 'throw new Error("private");';
  const files = new Map([
    [file, { content: original, mode: "100644" }],
    [second, { content: "export default 0;", mode: "100644" }],
  ]);
  materialize(cwd, files);
  const project = "Xuefeng-Zhu_RoundTrip";
  const issues = [file, second].map(path => ({ project, component: `${project}:${path}`, rule: "javascript:S123", line: 1 }));
  const source = () => files;
  const result = await watchPR([...args, second], {
    ...f, crew: undefined, source, validate: value => checkPatch(value, cwd),
    repair(command, options) {
      return develop(command, { ...options, source, temp: home, runGit: () => home, request: () => json({ issues }),
        worker(dir) {
          writeFileSync(join(dir, file), updated);
          writeFileSync(join(dir, second), tail);
          return worker;
        },
      });
    },
  });
  assert.equal(result.receipt.validation, "passed");
  assert.deepEqual(result.receipt.checks, { scripts: 2, json: 0, gitApplyCheck: true });
  assert.deepEqual(result.receipt.files, [
    { file, before: sha(original), after: sha(updated) },
    { file: second, before: sha("export default 0;"), after: sha(tail) },
  ]);
  assert.equal(result.diff.match(/^@@ /gm).length, 3);
  assert.match(result.diff, /No newline at end of file/);
  assert.doesNotMatch(JSON.stringify(result.receipt), /private/);
  for (const [path, { content }] of files) assert.equal(readFileSync(join(cwd, path), "utf8"), content);
});

test("parse-only validation fails closed and journals only a boolean", async t => {
  for (const [path, after, passed] of [
    [file, "export const = 1;", false], ["src/example.js", "throw ;", false],
    ["package.json", '{"private":}', false], ["package.json", '{"private":true}', true],
    ["README.md", "throw ;", true],
  ]) {
    const f = fixture();
    const before = path === "package.json" ? "{}" : "old";
    const files = new Map([[path, { content: `${before}\n`, mode: "100644" }]]);
    const home = mkdtempSync(join(tmpdir(), "roundtrip-watch-test-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const cwd = join(home, "checkout");
    materialize(cwd, files);
    const candidate = patch(lineDiff(path, before, after));
    candidate.receipt.files = [{ file: path, before: sha(`${before}\n`), after: sha(`${after}\n`) }];
    const steps = [];
    const result = await watchPR(["7", path], {
      ...f, source: () => files, validate: value => checkPatch(value, cwd),
      repair(command) { f.repairs.push(command); return candidate; },
      async crew(input) {
        const value = await f.crew(input);
        steps.push({ name: input.steps[0].name, dir: input.dir, value });
        return value;
      },
    });
    assert.deepEqual(steps.map(step => step.name), ["watch_gate", "watch_validation"]);
    assert.equal(steps[1].value, passed);
    for (const step of steps) assert.equal(existsSync(step.dir), false);
    assert.equal(f.repairs.length, 1);
    assert.equal(result.receipt.gate, "ERROR");
    if (passed) {
      assert.equal(result.diff, candidate.diff);
      assert.deepEqual(result.receipt.checks, { scripts: 0, json: Number(path === "package.json"), gitApplyCheck: true });
    } else {
      denied(result);
      assert.equal(result.receipt.validation, "failed");
      assert.equal(result.receipt.checks, undefined);
    }
  }
});

test("invalid arguments, CI, wrong PR or inconsistent gate never delegate", async () => {
  const f = fixture();
  denied(await watchPR(["07", file], f));
  denied(await watchPR(args, { ...f, env: { CI: "true" } }));
  assert.equal(f.requests.length, 0);
  for (const change of [{ state: "closed" }, { number: 8 }, { base: { ...pr.base, ref: "other" } },
    { head: { ...pr.head, repo: { full_name: "fork/RoundTrip" } } }, { head: { ...pr.head, ref: "other" } }]) {
    denied(await watchPR(args, { ...f, request: () => json({ ...pr, ...change }) }));
  }
  denied(await watchPR(args, { ...f, request: () => { throw new Error("private timeout"); } }));
  for (const change of [{ number: "8" }, { revision: "b".repeat(40) }, { status: "UNAVAILABLE" },
    { status: "OK" }, { decision: "needs_review" }, { status: "MISMATCH" }]) {
    denied(await watchPR(args, { ...f, review: () => ({ ...error, ...change }) }));
  }
  assert.deepEqual(f.repairs, []);
});

test("local and remote changes withhold output before and after delegation", async () => {
  for (const staleAt of [2, 3]) {
    const f = fixture();
    let reads = 0;
    const request = () => json(++reads < staleAt ? pr : { ...pr, head: { ...pr.head, sha: "b".repeat(40) } });
    denied(await watchPR(args, { ...f, request }));
    assert.equal(f.repairs.length, staleAt - 2);
  }
  const f = fixture();
  let current = f.head();
  denied(await watchPR(args, { ...f, head: () => current, validate() {
    current = { branch: "other", revision };
    return true;
  } }));
});

test("crew replay cannot repeat a repair, even on failure; diagnostics are excluded", async () => {
  const f = fixture();
  const crew = async input => { await f.crew(input); return f.crew(input); };
  const result = await watchPR(args, { ...f, crew });
  assert.equal(result.diff, diff);
  assert.doesNotMatch(JSON.stringify(result.receipt), /private/);
  assert.equal(f.repairs.length, 1);
  let attempts = 0;
  denied(await watchPR(args, { ...f, crew, repair() { attempts++; throw new Error("private"); } }));
  assert.equal(attempts, 1);
});

test("reject malformed or unsafe patches, inconsistent receipts and failed validation", async () => {
  const f = fixture();
  for (const value of ["", "private", diff + "private\n", diff.replaceAll(file, "../outside"),
    diff.replace(`+++ b/${file}`, "+++ b/README.md"), diff.replace("100644", "120000"),
    diff.replace("+next", "+other"), diff.replace("+next", "+\0")]) {
    denied(await watchPR(args, { ...f, repair: () => patch(value) }));
  }
  for (const change of [{ number: "8" }, { gate: "OK" }, { outcome: "blocked" }, { files: [] },
    { patchSha256: sha("other") }, { worker: { ...worker, succeeded: 0 } }]) {
    const result = patch();
    Object.assign(result.receipt, change);
    denied(await watchPR(args, { ...f, repair: () => result }));
  }
  const result = await watchPR(args, { ...f, validate: () => false });
  denied(result);
  assert.equal(result.receipt.validation, "failed");
});
