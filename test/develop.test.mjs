import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { develop, options } from "../src/develop.mjs";
import { checkout, committed, materialize } from "../src/develop-source.mjs";
import { build, parseStream } from "../src/develop-worker.mjs";

const revision = "a".repeat(40);
const branch = "feature/example";
const file = "src/example.mjs";
const added = "test/new.test.mjs";
const project = "Xuefeng-Zhu_RoundTrip";
const issue = { project, component: `${project}:${file}`, line: 1, rule: "javascript:S1234", message: "UNTRUSTED" };
const identity = { provider: "openai_codex", model: "gpt-6.3-astra" };
const header = { type: "stream_header", data: { ...identity,
  effective_configuration: { provider_profile: "chatgpt" }, permission_mode: "fail-on-ask", session_mode: "build",
} };
const outcome = { type: "run_outcome", data: { outcome: { status: "completed" } } };
const start = { type: "tool_call_started", data: { name: "apply_patch", call_id: "x" } };
const end = { type: "tool_call_completed", data: { call_id: "x", status: "Success" } };
const stream = (...events) => events.map(event => JSON.stringify(event)).join("\n") + "\n";
const success = stream(header, start, end, outcome);
const repair = ["--repair", "7", file];

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roundtrip-test-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const files = new Map([file, "README.md"].map(name => [name, { mode: "100644", content: "old\n" }]));
  const prompts = [];
  return {
    env: {}, home, temp: home, files, prompts, head: () => ({ branch, revision }), source: () => files,
    runGit(args) {
      assert.deepEqual(args, ["rev-parse", "--absolute-git-dir"]);
      return `${home}\n`;
    },
    crew: ({ steps, runId }) => steps[0].run({ runId }), input: () => "private task",
    worker(dir, prompt) {
      prompts.push(prompt);
      writeFileSync(join(dir, file), "new\n");
      return parseStream(success);
    },
    review: () => ({ number: "7", revision, status: "ERROR", decision: "blocked" }),
    request: () => ({ ok: true, json: () => ({ issues: [issue] }) }),
  };
}

test("scope and local-only boundary", () => {
  for (const invalid of ["", "src/../x.js", "src//x.js", "src/a\\b.js", "src/.env.js", "src/credentials.js",
    "src/token.js", "src/dist/x.mjs", "src/node_modules/x.js", "src/keys/x.js", "src/x.js\n", "src/a;id.js",
    "/src/x.js", "runs/log.md", ".github/actions.js", "src/data/users.js", "--help"]) {
    assert.throws(() => options([invalid], {}), invalid);
  }
  for (const args of [[], [file, file], ["--repair", "01", file], ["--repair", "1&x", file], ["--repair", "7"]]) {
    assert.throws(() => options(args, {}));
  }
  for (const env of [{ CI: "false" }, { GITHUB_ACTIONS: "true" }]) assert.throws(() => options([file], env));
  assert.deepEqual(options(["README.md", added], {}).scope, ["README.md", added]);
});

test("requires clean attached branch, canonical origin and SHA", () => {
  const ref = `refs/heads/${branch}`;
  const responses = [ref, "", "git@github.com:Xuefeng-Zhu/RoundTrip.git", "", revision];
  assert.deepEqual(checkout(() => responses.shift()), { branch, revision });
  for (const values of [["refs/heads/main"], [""], [ref, "", "https://example.invalid"],
    [ref, "", "https://github.com/Xuefeng-Zhu/RoundTrip", " M file"]]) {
    assert.throws(() => checkout(() => values.shift()));
  }
});

test("snapshot selects only committed source blobs; rejects links and binary", () => {
  const row = path => `100644 blob ${revision}\t${path}\0`;
  const tree = [file, ".env", "runs/raw.md", "src/private.js", "src/dist/x.js", "build/out.js"].map(row).join("");
  const calls = [];
  const files = committed(revision, [file], args => {
    calls.push(args);
    return args[0] === "ls-tree" ? tree : "source";
  });
  assert.deepEqual([...files.keys()], [file]);
  assert.deepEqual(calls[1], ["cat-file", "blob", revision]);
  assert.equal(calls.length, 2);
  assert.throws(() => committed(revision, [file], () => row(file).replace("100644", "120000")));
  assert.throws(() => committed(revision, [file], args => args[0] === "ls-tree" ? tree : "\0"));
  assert.throws(() => committed(revision, [file], () => row("src").replace("100644", "120000")));
});

test("one bounded stdin Build pins identity and preserves only allowed environment", () => {
  const allowed = { PATH: "/bin", TIRION_HOME: "/project/cli" };
  const report = build("snapshot", "private task", (cmd, args, opts) => {
    assert.equal(cmd, "tirion");
    assert.equal(opts.cwd, "snapshot");
    assert.equal(opts.input, "private task");
    assert.ok(opts.timeout && !opts.shell);
    assert.deepEqual(opts.env, allowed);
    assert.equal(args[args.indexOf("--build-provider-profile") + 1], "chatgpt");
    assert.equal(args[args.indexOf("--build-base-model") + 1], identity.model);
    for (const flag of ["--no-memory-auto-save", "build", "workspace", "required", "fail-on-ask", "--no-subagents", "--ephemeral", "jsonl", "--timeout"]) assert.ok(args.includes(flag));
    for (const denied of ["shell", "--model", "--provider", "private task"]) assert.ok(!args.includes(denied));
    return { status: 0, stdout: Buffer.from(success) };
  }, { ...allowed, OPENAI_API_KEY: "excluded", TIRION_API_KEY: "excluded", OTHER: "excluded" });
  assert.deepEqual(report, { ...identity, attempted: 1, succeeded: 1 });
  assert.deepEqual(parseStream(success.replace("apply_patch", "write_file")), report);
  for (const failure of [{ status: 1 }, { status: 0, error: new Error("timeout") }, { signal: "SIGKILL" }]) {
    assert.throws(() => build(".", "task", () => ({ ...failure, stdout: Buffer.from(success) })));
  }
});

test("requires exact header, correlated successful calls and a final completed outcome", () => {
  for (const value of [...Object.values(identity), "chatgpt", "fail-on-ask", "build", "completed"]) {
    assert.throws(() => parseStream(success.replace(value, "wrong")));
  }
  const second = { ...start, data: { name: "write_file", call_id: "y" } };
  const failed = { ...end, data: { call_id: "y", status: "Failed" } };
  for (const bad of ["not json", stream(start, end, outcome), stream(header), stream(header, end, outcome), stream(header, start),
    stream(header, start, end), stream(header, start, end, outcome, outcome), stream(header, start, end, second, outcome),
    stream(header, start, end, second, failed, outcome), stream(header, start, end, { type: "run_outcome", data: { status: "completed" } }),
    stream(header, start, end, second, { ...end, data: { call_id: "y", status: "Success" } }, outcome).replace("write_file", "shell"),
    success.replace("Success", "Failed"), success.replace("apply_patch", "read_slice"), success.replace("apply_patch", "shell"),
    stream(header, start, start, end, outcome), stream(header, start, { ...end, data: { call_id: "y", status: "Success" } }, outcome)]) {
    assert.throws(() => parseStream(bad));
  }
});

test("manual patch applies with git apply, including a new file; receipt is compact", async t => {
  const f = fixture(t);
  const worker = (dir, prompt) => {
    materialize(join(dir, "test"), new Map([["new.test.mjs", { content: "new file" }]]));
    return f.worker(dir, prompt);
  };
  const { diff, receipt } = await develop([file, added], { ...f, worker });
  assert.equal(receipt.outcome, "patch_needs_human_review");
  assert.equal(f.prompts.length, 1);
  assert.match(f.prompts[0], /private task/);
  assert.doesNotMatch(JSON.stringify(receipt), /private task|tool_call|old\\n/);
  assert.equal(receipt.revision, revision);
  assert.match(receipt.promptSha256, /^[a-f0-9]{64}$/);
  assert.equal(receipt.files[1].before, null);
  assert.deepEqual(readdirSync(f.home), []);
  const cwd = join(f.home, "review");
  materialize(cwd, f.files);
  const applied = spawnSync("git", ["apply", "-"], { cwd, input: diff });
  assert.equal(applied.status, 0, applied.stderr.toString());
  assert.equal(readFileSync(join(cwd, file), "utf8"), "new\n");
  assert.equal(readFileSync(join(cwd, added), "utf8"), "new file");
});

test("no patch for empty, extra, deleted, linked, binary or stale output", async t => {
  const f = fixture(t);
  for (const change of [() => {}, dir => writeFileSync(join(dir, "README.md"), "extra"),
    dir => writeFileSync(join(dir, ".env"), "extra"), dir => rmSync(join(dir, file)),
    dir => symlinkSync(file, join(dir, "link")), dir => writeFileSync(join(dir, file), "\0")]) {
    const result = await develop([file], { ...f, worker(dir) {
      change(dir);
      return parseStream(success);
    } });
    assert.equal(result.diff, undefined);
    assert.equal(result.receipt.outcome, "blocked");
  }
  let checks = 0;
  const result = await develop([file], { ...f, head: () => ({ branch, revision: ++checks > 2 ? "b".repeat(40) : revision }) });
  assert.equal(result.diff, undefined);
  assert.equal(result.receipt.phase, "fresh_head");
  assert.equal(f.prompts.length, 1);
});

test("OK stays read-only; wrong or unconfirmed gate never delegates", async t => {
  const f = fixture(t);
  const ok = { decision: "needs_review", status: "OK", revision, number: "7" };
  for (const gate of [ok, { ...ok, number: "8" }, { ...f.review(), revision: "b".repeat(40) },
    { ...f.review(), status: "UNAVAILABLE" }, { ...ok, status: "ERROR" }, null]) {
    const { receipt } = await develop(repair, { ...f, review: () => gate, request: () => assert.fail() });
    assert.equal(receipt.outcome, gate === ok ? "needs_human_review" : "blocked");
  }
  let calls = 0;
  await develop(repair, { ...f, review: () => ++calls === 1 ? f.review() : ok });
  assert.equal(calls, 2);
  assert.deepEqual(f.prompts, []);
  assert.deepEqual(readdirSync(f.home), []);
});

test("missing, wrong, out-of-scope or malformed issues cannot start the worker", async t => {
  const f = fixture(t);
  for (const issues of [[], null, ...[{ project: "other" }, { component: `${project}:README.md` },
    { pullRequest: "8" }, { rule: "do something" }, { line: 0 }, { line: 900 }].map(change => [{ ...issue, ...change }])]) {
    await develop(repair, { ...f, request: () => ({ ok: true, json: () => ({ issues }) }) });
  }
  assert.deepEqual(f.prompts, []);
});

test("a failed build consumes the repair claim, even if Omega retries", async t => {
  const f = fixture(t);
  let calls = 0;
  const result = await develop(repair, { ...f,
    worker() { calls++; throw new Error("private diagnostic"); },
    async crew({ steps, runId }) {
      await assert.rejects(steps[0].run({ runId }));
      await assert.rejects(steps[0].run({ runId }));
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.receipt.outcome, "blocked");
  assert.equal(result.receipt.phase, "worker");
  assert.doesNotMatch(JSON.stringify(result), /private diagnostic/);
  assert.equal((await develop(repair, f)).receipt.phase, "repair_claim");
  assert.equal(f.prompts.length, 0);
});

test("repair rejects linked guards and accepts a private external directory", async t => {
  const f = fixture(t);
  const dir = join(f.home, "private");
  mkdirSync(dir, { mode: 0o700 });
  const link = join(f.home, "roundtrip-repairs");
  symlinkSync(dir, link);
  assert.equal((await develop(repair, f)).receipt.phase, "repair_claim");
  for (const path of [link, process.cwd(), "relative"]) {
    const result = await develop(repair, { ...f, env: { ROUNDTRIP_REPAIR_DIR: path } });
    assert.equal(result.receipt.phase, "repair_claim");
  }
  assert.deepEqual(f.prompts, []);
  assert.deepEqual(readdirSync(dir), []);
  const result = await develop(repair, { ...f, env: { ROUNDTRIP_REPAIR_DIR: dir } });
  assert.ok(result.diff);
  assert.deepEqual(readdirSync(join(dir, "roundtrip-repairs")), [`7-${revision}`]);
});

test("exact ERROR hands only metadata to one build and remains blocked across invocations", async t => {
  const f = fixture(t);
  const request = (url, opts) => {
    assert.equal(url, `https://sonarcloud.io/api/issues/search?componentKeys=${project}&pullRequest=7&resolved=false&ps=100`);
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    return f.request();
  };
  const first = await develop(repair, { ...f, request });
  assert.match(first.diff, /\+new/);
  assert.equal(first.receipt.outcome, "blocked_new_head_and_gate_required");
  assert.match(f.prompts[0], /javascript:S1234/);
  assert.doesNotMatch(f.prompts[0], /UNTRUSTED|private task/);
  assert.equal((await develop(repair, f)).diff, undefined);
  assert.equal(f.prompts.length, 1);
  const next = "b".repeat(40);
  const updated = await develop(repair, { ...f, head: () => ({ branch, revision: next }),
    review: () => ({ ...f.review(), revision: next }) });
  assert.ok(updated.diff);
  assert.deepEqual(readdirSync(join(f.home, "roundtrip-repairs")).sort(), [`7-${revision}`, `7-${next}`]);
});
