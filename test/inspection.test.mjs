import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "../examples/inspection.mjs";

const root = join(import.meta.dirname, "..");
const sha = "a".repeat(40), other = "b".repeat(40);
const archive = label => `Archive: ${label}\nThis checks local consistency only. Review the original artifacts before adoption.\n`;
const outputs = [
  JSON.stringify({ tip: sha, commits: 2, receipts: 3, filesChecked: 5, extra: "PRIVATE" }) + "\nPRIVATE\n",
  "ℹ tests 17\nℹ pass 17\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\n",
  ["79fda4e", "9f4edb5", "1d40d65"].map(archive).join(""),
  "Verified published issue and supplement. Open runs/latest/index.html\n",
  archive("50d7d46") + "Open runs/follow-up/index.html\n",
  "Progress: at kill batches=1 orders=512; final batches=3 orders=1536 remaining=0 elapsed=9.1s\nPASS\n",
];

// Real crew and private scratch storage, but neither Git nor Node is launched.
async function fixture({ args = [], shallow = false, dirtyAt, changedAt, overrides = {} } = {}) {
  const calls = [], messages = [], reads = [];
  const receipt = await inspect(args, {
    log: line => messages.push(line),
    read(argv, cwd) {
      reads.push({ argv, cwd });
      if (argv.includes("status")) return calls.length === dirtyAt ? "?? PRIVATE\n" : "";
      if (argv.includes("--show-prefix")) return "\n";
      if (argv.includes("--is-shallow-repository")) return `${shallow}\n`;
      if (argv.at(-1) === "HEAD") return `${calls.length === changedAt ? other : sha}\n`;
      assert.fail("unexpected Git operation");
    },
    spawn(bin, argv, options) {
      const index = calls.length;
      const mode = statSync(options.env.TMPDIR).mode & 0o077;
      calls.push({ bin, argv, options, mode });
      return { status: 0, signal: null, stdout: outputs[index], stderr: "PRIVATE", ...overrides[index] };
    },
  });
  assert.doesNotMatch(JSON.stringify({ receipt, messages }), /PRIVATE/);
  for (const { options } of calls) assert(!existsSync(options.env.TMPDIR));
  return { receipt, calls, messages, reads };
}

test("fixed offline tour, pinned root, private environment and measured summaries", async () => {
  const { receipt, calls, reads } = await fixture();
  assert.equal(receipt.status, "passed");
  assert.equal(receipt.sha, sha);
  assert(reads.every(r => r.cwd === root));
  assert.deepEqual(calls.map(c => c.argv), [
    ["examples/receipts.mjs", sha],
    ["--test", "--test-concurrency=2", "test/watch-pr.test.mjs", "test/retail.test.mjs",
      "test/receipts.test.mjs", "test/follow.test.mjs", "test/follow-up.test.mjs", "test/workflow.test.mjs"],
    ["examples/verify-night.mjs"], ["examples/latest.mjs"], ["examples/follow-up.mjs"], ["examples/judge.mjs"],
  ]);
  for (const { bin, options, mode } of calls) {
    assert.equal(bin, process.execPath);
    assert.equal(options.cwd, root);
    assert.equal(options.shell, false);
    assert(options.timeout > 0 && options.timeout <= 300_000);
    assert(options.maxBuffer > 0 && options.maxBuffer <= 1024 * 1024);
    assert.equal(options.killSignal, "SIGKILL");
    if (process.platform !== "win32") assert.equal(mode, 0);
    const dir = calls[0].options.env.TMPDIR;
    const expected = { HOME: dir, TMPDIR: dir, TMP: dir, TEMP: dir, PATH: process.env.PATH ?? "/usr/bin:/bin" };
    if (process.env.SYSTEMROOT) expected.SYSTEMROOT = process.env.SYSTEMROOT;
    assert.deepEqual(options.env, expected);
  }
  assert(receipt.tasks.every(task => task.status === "passed" && task.ms >= 0));
  assert.deepEqual(receipt.tasks[0].counts, { commits: 2, receipts: 3, filesChecked: 5 });
  assert.equal(receipt.tasks[1].counts.pass, 17);
  assert.equal(receipt.tasks.at(-1).counts.orders, 1536);
});

test("reject options, shallow or dirty checkouts before starting", async () => {
  for (const input of [{ args: ["--live"] }, { shallow: true }, { dirtyAt: 0 }]) {
    const { receipt, calls } = await fixture(input);
    assert.equal(receipt.status, "failed");
    assert.equal(calls.length, 0);
  }
});

test("checkout changes stop the next task or invalidate the final receipt", async () => {
  for (const input of [{ changedAt: 1 }, { changedAt: 6 }, { dirtyAt: 6 }]) {
    const { receipt, calls } = await fixture(input);
    assert.equal(receipt.status, "failed");
    assert.equal(receipt.checkoutChanged, true);
    assert.equal(calls.length, input.changedAt ?? input.dirtyAt);
  }
});

test("bounded failures and incomplete evidence never advance or expose diagnostics", async () => {
  for (const [index, failure] of [
    [0, { error: { code: "ETIMEDOUT", message: "PRIVATE" } }],
    [0, { error: { code: "ENOBUFS" } }], [0, { status: 1 }], [0, { signal: "SIGKILL" }],
    [0, { stderr: "x".repeat(1024 * 1024 + 1) }], [0, { stdout: outputs[0].replace(sha, other) }],
    [1, { stdout: outputs[1].replace("skipped 0", "skipped 1") }],
    [2, { stdout: archive("79fda4e") }], [3, { stdout: "" }], [4, { stdout: archive("50d7d46") }],
    [5, { stdout: "PASS\n" }],
  ]) {
    const { receipt, calls, messages } = await fixture({ overrides: { [index]: failure } });
    assert.equal(receipt.status, "failed");
    assert.equal(receipt.failedStage, receipt.tasks[index].name);
    assert.equal(receipt.tasks[index].status, "failed");
    assert.equal(calls.length, index + 1);
    assert.match(messages.at(-1), /npm run judge:all/);
  }
});
