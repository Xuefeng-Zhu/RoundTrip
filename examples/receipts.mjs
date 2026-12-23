import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { git, sourcePath } from "../src/develop-source.mjs";

const base = "50d7d46d5babba192e2c2a268cc12f893dbb9eec";
const initial = ["evidence/watch-build.json", "evidence/retail-build.json"];
const oid = /^[0-9a-f]{40}$/;
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const regular = /^100(?:644|755)$/;

function check(ok, reason = "Invalid Tirion receipt") {
  if (!ok) throw new Error(reason);
}

function bounded(run) {
  let calls = 1500, bytes = 64 * 1024 * 1024;
  return args => {
    check(--calls >= 0, "Git call limit exceeded");
    const result = run(args);
    bytes -= Buffer.byteLength(result);
    check(bytes >= 0, "Audit size limit exceeded");
    return result;
  };
}

// Read stored parents, not a revision range that could silently omit history.
function commit(run, id) {
  check(run(["cat-file", "-t", id]) === "commit\n", "Expected a commit");
  const [tree, ...headers] = run(["cat-file", "commit", id]).split("\n\n", 1)[0].split("\n");
  const parents = headers.filter(line => line.startsWith("parent ")).map(line => line.slice(7));
  check(/^tree [0-9a-f]{40}$/.test(tree) && parents.every(p => oid.test(p)), "Bad commit header");
  return { id, tree: tree.slice(5), parents };
}

function history(run, tip) {
  let head = commit(run, tip);
  if (head.parents.length === 2) {
    check(head.parents[0] === base, "Wrong merge base");
    const branch = commit(run, head.parents[1]);
    check(head.tree === branch.tree, "Merge changed the tree");
    head = branch;
  }
  const chain = [];
  while (head.id !== base) {
    check(chain.length < 100 && head.parents.length === 1, "Expected linear sprint history");
    const parent = commit(run, head.parents[0]);
    chain.push({ parent, head });
    head = parent;
  }
  check(chain.length, "Empty sprint");
  return chain.reverse();
}

function rawChange(header) {
  const match = /^:(000000|100644|100755) (100644|100755) ([a-f0-9]{40}) ([a-f0-9]{40}) ([AM])$/.exec(header);
  check(match, "Unsupported change");
  const [, oldMode, mode, before, after, status] = match;
  const added = status === "A";
  check(added ? oldMode === "000000" : oldMode === mode, "Mode change");
  check(added === /^0{40}$/.test(before) && before !== after && !/^0{40}$/.test(after), "Invalid blob IDs");
  return { before: added ? null : before, after, mode };
}

function evidence(file, change, first) {
  check(!change.before && change.mode === "100644", "Evidence must be new non-executable data");
  if (initial.includes(file)) {
    check(first, "Late initial receipt");
    return true;
  }
  if (file.startsWith("evidence/shift-build/")) {
    check(!first && /^evidence\/shift-build\/[a-z0-9-]+\.json$/.test(file), "Invalid receipt path");
    return true;
  }
  // The prior shift's generated report is data, not a worker receipt.
  if (file === "evidence/night-50d7d46/original.html") return false;
  const parts = file.split("/");
  const name = parts.pop();
  check(parts.shift() === "evidence" && parts.every(part => /^[\w-]+$/.test(part)) &&
    /^[\w-]+\.(?:json|jsonl|log|txt|csv|data)(?:\.gz)?$/.test(name), "Unexpected evidence");
  return false;
}

function changes(run, parent, head) {
  const fields = run(["diff-tree", "--no-commit-id", "-r", "--raw", "--no-abbrev", "-z",
    "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", parent.tree, head.tree, "--"]).split("\0");
  check(fields.pop() === "" && fields.length <= 400 && fields.length % 2 === 0, "Invalid diff");
  const seen = new Set(), files = new Map(), receipts = new Map();
  for (let i = 0; i < fields.length; i += 2) {
    const file = fields[i + 1], change = rawChange(fields[i]);
    check(file.length <= 200 && !seen.has(file.toLowerCase()), "Invalid or duplicate path");
    seen.add(file.toLowerCase());
    if (sourcePath(file)) files.set(file, change);
    else if (evidence(file, change, parent.id === base)) receipts.set(file, change.after);
  }
  if (parent.id === base) check(initial.every(file => receipts.has(file)), "Missing initial receipts");
  check(receipts.size && files.size, "Missing receipts or source changes");
  return { files, receipts };
}

function timestamp(value) {
  check(typeof value === "string" && new Date(value).toISOString() === value);
  return Date.parse(value);
}

function validate(receipt, revision) {
  const { worker, files, outcome } = receipt;
  check(receipt.revision === revision && digest(receipt.patchSha256));
  check(worker?.provider === "openai_codex" && worker.model === "gpt-6.3-astra");
  const { attempted, succeeded } = worker;
  check(Number.isSafeInteger(attempted) && attempted > 0 && succeeded === attempted);
  check(Array.isArray(files) && files.length > 0 && files.length <= 20);
  if (outcome === "patch_needs_human_review") {
    check(digest(receipt.promptSha256) && timestamp(receipt.started) <= timestamp(receipt.finished));
  } else {
    check(outcome === "blocked_new_head_and_gate_required" && receipt.gate === "ERROR");
    check(receipt.validation === "passed" && typeof receipt.number === "string" && /^[1-9]\d{0,14}$/.test(receipt.number));
  }
  return files;
}

function blob(run, id) {
  check(run(["cat-file", "-t", id]) === "blob\n", "Expected a blob");
  const content = run(["cat-file", "blob", id]);
  check(Buffer.byteLength(content) <= 524288, "Oversized blob");
  return content;
}

function hash(run, id) {
  return id === null ? null : createHash("sha256").update(blob(run, id)).digest("hex");
}

function scopedBlob(run, tree, file) {
  const row = run(["ls-tree", "-z", "--full-tree", tree, "--", file]);
  const [mode, type, id] = row.split("\t", 1)[0].split(" ");
  check(regular.test(mode) && type === "blob" && oid.test(id) && row === `${mode} blob ${id}\t${file}\0`,
    "Missing or invalid scoped file");
  return id;
}

function verify(run, parent, files, entries) {
  const seen = new Set();
  let edited = 0;
  for (const { file, before, after } of entries) {
    check(sourcePath(file) && !seen.has(file.toLowerCase()), "Invalid receipt scope");
    seen.add(file.toLowerCase());
    check((before === null || digest(before)) && digest(after));
    if (before === after) {
      // A different worker may own the change; this entry only describes its input.
      check(hash(run, scopedBlob(run, parent.tree, file)) === before, "Scoped input mismatch");
      continue;
    }
    const change = files.get(file);
    check(change && hash(run, change.before) === before && hash(run, change.after) === after,
      "Duplicate, unexpected or mismatched change");
    files.delete(file);
    edited++;
  }
  check(edited, "Receipt covers no changes");
}

export function audit(args = [], runGit = git) {
  check(args.length === 0 || (args.length === 1 && typeof args[0] === "string" && oid.test(args[0])),
    "Usage: node examples/receipts.mjs [full lowercase tip SHA]");
  const run = bounded(runGit);
  check(run(["rev-parse", "--is-shallow-repository"]) === "false\n", "Full clone required");
  const tip = args[0] ?? run(["rev-parse", "--verify", "HEAD"]).trim();
  check(oid.test(tip), "Invalid HEAD");
  const chain = history(run, tip);
  const totals = { commits: chain.length, receipts: 0, filesChecked: 0, tip };
  for (const { parent, head } of chain) {
    const { files, receipts } = changes(run, parent, head);
    totals.filesChecked += files.size;
    totals.receipts += receipts.size;
    for (const id of receipts.values()) {
      const entries = validate(JSON.parse(blob(run, id)), parent.id);
      verify(run, parent, files, entries);
    }
    check(!files.size, "Unaccounted source changes");
  }
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(audit(process.argv.slice(2))));
    console.log("Historical content consistency only. Unsigned receipts do not prove authorship, worker execution or patch serialization.");
  } catch (error) {
    console.error("Receipt audit failed:", error instanceof SyntaxError ? "Invalid receipt JSON" : error.message);
    process.exitCode = 1;
  }
}
