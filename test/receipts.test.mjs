import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { audit } from "../examples/receipts.mjs";

const base = "50d7d46d5babba192e2c2a268cc12f893dbb9eec";
const id = n => n.toString(16).padStart(40, "0");
const first = id(11), tip = id(12), merge = id(13);
const sha = value => createHash("sha256").update(value).digest("hex");
const old = "café\r\n", next = "updated\n";
const file = "examples/watch.mjs";
const worker = { provider: "openai_codex", model: "gpt-6.3-astra", attempted: 4, succeeded: 4 };
const patchSha256 = sha("not a serialized diff");
const timestamp = "2026-12-23T00:00:00.000Z";
const added = (path, n) => `:000000 100644 ${id(0)} ${id(n)} A\0${path}\0`;
const commit = (tree, ...parents) => `tree ${id(tree)}\n${parents.map(p => `parent ${p}\n`).join("")}\nmessage`;

function develop(path, content) {
  return { revision: base, outcome: "patch_needs_human_review", worker: { ...worker }, patchSha256,
    started: timestamp, finished: timestamp, promptSha256: sha("prompt"), extra: true,
    files: [{ file: path, before: null, after: sha(content) }] };
}

function fixture() {
  const watch = develop(file, old), retail = develop("examples/retail.mjs", "retail");
  const repair = { revision: first, outcome: "blocked_new_head_and_gate_required", worker: { ...worker },
    number: "7", gate: "ERROR", validation: "passed", patchSha256,
    files: [{ file, before: sha(old), after: sha(next) },
      { file: "README.md", before: sha("doc"), after: sha("doc") }] };
  const commits = { [base]: commit(20), [first]: commit(21, base), [tip]: commit(22, first),
    [merge]: commit(22, base, tip) };
  const blobs = { [id(1)]: old, [id(2)]: "retail", [id(3)]: next, [id(4)]: "doc",
    [id(5)]: watch, [id(6)]: retail, [id(7)]: repair };
  const f = { watch, retail, repair, commits, blobs, shallow: "false\n",
    scope: `100644 blob ${id(4)}\tREADME.md\0`,
    initial: added(file, 1) + added("examples/retail.mjs", 2) + added("evidence/watch-build.json", 5) +
      added("evidence/retail-build.json", 6) + added("evidence/logs/run.jsonl.gz", 8),
    later: `:100644 100644 ${id(1)} ${id(3)} M\0${file}\0` + added("evidence/shift-build/fix-1.json", 7) };
  f.run = args => {
    const [cmd, flag, key] = args;
    if (cmd === "rev-parse") return flag === "--verify" ? `${tip}\n` : f.shallow;
    if (cmd === "ls-tree") {
      assert.deepEqual(args.slice(-3), [id(21), "--", "README.md"]);
      return f.scope;
    }
    if (cmd === "diff-tree") {
      for (const option of ["--no-renames", "--no-ext-diff", "--no-textconv", "-z"]) assert.ok(args.includes(option));
      if (args.at(-2) === id(21)) return f.initial;
      assert.deepEqual(args.slice(-3), [id(21), id(22), "--"]);
      return f.later;
    }
    assert.equal(cmd, "cat-file");
    if (key in commits) return flag === "-t" ? "commit\n" : commits[key];
    assert.ok(key in blobs);
    if (flag === "-t") return "blob\n";
    return typeof blobs[key] === "string" ? blobs[key] : JSON.stringify(blobs[key]);
  };
  return f;
}

test("HEAD, explicit tip and identical integration merge check exact committed contents", () => {
  const totals = { commits: 2, receipts: 3, filesChecked: 3, tip };
  assert.deepEqual(audit([], fixture().run), totals);
  assert.deepEqual(audit([tip], fixture().run), totals);
  assert.deepEqual(audit([merge], fixture().run), { ...totals, tip: merge });
});

test("reject refs, paths and extra arguments before invoking git", () => {
  for (const args of [["HEAD"], ["--help"], ["../file"], ["AB".repeat(20)], ["abc"], [tip, first]]) {
    assert.throws(() => audit(args, () => assert.fail()), /Usage/);
  }
});

test("require full, nonempty linear history and exact merge shape", () => {
  assert.throws(() => audit([base], fixture().run), /Empty/);
  for (const invalid of [commit(23, base, tip), commit(22, first, tip), commit(22, base, tip, first)]) {
    const f = fixture();
    f.commits[merge] = invalid;
    assert.throws(() => audit([merge], f.run), /merge|Merge|linear/);
  }
  for (const invalid of [commit(21), commit(21, base, base), commit(21, first)]) {
    const f = fixture();
    f.commits[first] = invalid;
    assert.throws(() => audit([], f.run), /linear/);
  }
  const f = fixture();
  f.shallow = "true\n";
  assert.throws(() => audit([], f.run), /Full clone/);
});

test("accept variable edit counts only when every attempt succeeded", () => {
  const valid = fixture();
  for (const [receipt, count] of [[valid.watch, 1], [valid.retail, 2], [valid.repair, 7]]) {
    Object.assign(receipt.worker, { attempted: count, succeeded: count });
  }
  assert.equal(audit([], valid.run).receipts, 3);

  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  for (const [attempted, succeeded] of [[2, 1], [1, 2], [0, 0], [-1, -1], [unsafe, unsafe], [1.5, 1.5], [1, "1"]]) {
    const f = fixture();
    Object.assign(f.repair.worker, { attempted, succeeded });
    assert.throws(() => audit([], f.run), /Invalid Tirion/);
  }
});

test("only the prior shift's original HTML report may be added as non-executable evidence", () => {
  const report = "evidence/night-50d7d46/original.html";
  const valid = fixture();
  valid.later += added(report, 9);
  assert.deepEqual(audit([], valid.run), { commits: 2, receipts: 3, filesChecked: 3, tip });

  for (const change of [
    added("evidence/night-50d7d46/other.html", 9),
    added("evidence/other/original.html", 9),
    added(report, 9).replace("100644", "120000"),
    added(report, 9).replace("100644", "100755"),
    `:100644 100644 ${id(8)} ${id(9)} M\0${report}\0`,
  ]) {
    const f = fixture();
    f.later += change;
    assert.throws(() => audit([], f.run), /Unexpected evidence|Unsupported change|Evidence must be new/);
  }
});

test("reject incomplete or inconsistent worker and outcome metadata", () => {
  for (const change of [{ revision: base }, { outcome: "blocked" }, { patchSha256: "bad" },
    { gate: "OK" }, { validation: undefined }, { number: "0" }, { files: [] },
    ...[{ attempted: 5 }, { succeeded: 3 }, { model: "other" }, { provider: "other" }]
      .map(fields => ({ worker: { ...worker, ...fields } }))]) {
    const f = fixture();
    Object.assign(f.repair, change);
    assert.throws(() => audit([], f.run), /Invalid Tirion/);
  }
  for (const change of [{ promptSha256: undefined }, { started: null }, { finished: "2026-01-01T00:00:00.000Z" }]) {
    const f = fixture();
    Object.assign(f.watch, change);
    assert.throws(() => audit([], f.run), /Invalid Tirion/);
  }
});

test("reject missing, misplaced, modified or malformed receipts and unsafe diffs", () => {
  for (const mutate of [
    f => f.initial = f.initial.replace(added("evidence/watch-build.json", 5), ""),
    f => f.later = f.later.replace(added("evidence/shift-build/fix-1.json", 7), ""),
    f => f.later = f.later.replace("fix-1", "../other"),
    f => f.later += `:100644 100644 ${id(5)} ${id(7)} M\0evidence/watch-build.json\0`,
    f => f.blobs[id(7)] = "{",
    f => f.later += added("src/other.mjs", 3),
    f => f.later += added("evidence/script.js", 3),
    f => f.later += added("src/../bad.js", 3),
    f => f.later += added(file, 3),
    f => f.later = f.later.slice(0, -1),
    f => f.later = f.later.replace("100644 100644", "100644 100755"),
    f => f.initial = f.initial.replace("100644", "120000"),
    f => f.later += `:100644 000000 ${id(1)} ${id(0)} D\0README.md\0`,
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => audit([], f.run), error => !(error instanceof assert.AssertionError), String(mutate));
  }
});

test("bind additions and modifications once, verify unchanged input against parent", () => {
  for (const mutate of [
    f => f.watch.files[0].before = sha(""),
    f => f.repair.files[0].before = sha(old.replace("\r", "")),
    f => f.repair.files[0].after = sha(next.trim()),
    f => f.repair.files[0].after = null,
    f => f.retail.files.push(f.watch.files[0]),
    f => f.repair.files.push(f.repair.files[0]),
    f => f.scope = "",
    f => f.scope = f.scope.replace("100644", "120000"),
    f => f.blobs[id(4)] = "wrong",
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(() => audit([], f.run), /mismatch|Invalid|Missing|Duplicate/, String(mutate));
  }
});
