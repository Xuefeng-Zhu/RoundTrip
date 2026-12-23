import { spawnSync } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function requireValid(condition) {
  if (!condition) throw new Error("Development request blocked");
}

const sensitive = /secret|credential|password|passwd|token|private|key|auth|id_(?:rsa|ed25519|ecdsa|dsa)|user[-_]?data|\.env/i;
const excluded = /^(?:dist|out|target|coverage|build|vendor|node_modules|runs|data|fixtures|generated|cache|config|keys|env|tmp)$/i;

export function sourcePath(file) {
  if (typeof file !== "string" || file.length > 200 || sensitive.test(file)) return false;
  if (["README.md", "package.json"].includes(file)) return true;
  if (!/^(src|examples|test)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.test)?\.(?:mjs|js|py|html|css|md)$/.test(file)) return false;
  return !file.split(/[/.]/).some(part => excluded.test(part));
}

export function text(bytes, max = 512 * 1024) {
  requireValid(bytes.length <= max && isUtf8(bytes));
  const value = bytes.toString();
  requireValid(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));
  return value;
}

export function git(args, cwd = process.cwd(), expected = 0) {
  const result = spawnSync("/usr/bin/git", ["--no-replace-objects", ...args], {
    cwd, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "" },
  });
  requireValid(!result.error && result.status === expected && isUtf8(result.stdout));
  return result.stdout.toString();
}

export function checkout(run = git) {
  const ref = run(["symbolic-ref", "HEAD"]).trim();
  requireValid(ref.startsWith("refs/heads/"));
  const branch = ref.slice("refs/heads/".length);
  requireValid(branch && !/^(main|master|HEAD|gh-pages)$/i.test(branch));
  requireValid(run(["rev-parse", "--show-prefix"]).trim() === "");
  const origin = run(["remote", "get-url", "origin"]).trim();
  requireValid(/^(https:\/\/github\.com\/|git@github\.com:)Xuefeng-Zhu\/RoundTrip(?:\.git)?$/i.test(origin));
  requireValid(!run(["-c", "core.fsmonitor=false", "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"]));
  const revision = run(["rev-parse", "--verify", "HEAD"]).trim();
  requireValid(/^[0-9a-f]{40}$/.test(revision));
  return { branch, revision };
}

// Read individual committed blobs, never working files, archives or checkout filters.
export function committed(revision, scope, run = git) {
  const files = new Map();
  let size = 0;
  const entries = run(["ls-tree", "-rz", "--full-tree", revision]).split("\0");
  requireValid(entries.pop() === "");
  for (const entry of entries) {
    const [info, file] = entry.split("\t", 2);
    if (entry !== `${info}\t${file}`) continue;
    requireValid(!scope.some(path => path.startsWith(`${file}/`)));
    if (!sourcePath(file)) continue;
    const [mode, type, hash] = info.split(" ");
    requireValid(type === "blob" && /^100(644|755)$/.test(mode) && /^[a-f0-9]{40}$/.test(hash));
    const content = text(Buffer.from(run(["cat-file", "blob", hash])));
    size += content.length;
    requireValid(size <= 8_000_000 && files.size < 500);
    files.set(file, { content, mode });
  }
  for (const file of scope) {
    if (files.has(file)) continue;
    requireValid(!run(["ls-tree", "-z", revision, "--", file]));
    // An ignored file or symlink may exist even with a clean git status.
    let path = "";
    for (const part of file.split("/")) {
      path = join(path, part);
      const item = lstatSync(path, { throwIfNoEntry: false });
      if (!item) break;
      requireValid(item.isDirectory() && path !== file);
    }
  }
  return files;
}

export function materialize(dir, files) {
  mkdirSync(dir);
  for (const [file, { content, mode }] of files) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { flag: "wx", mode: mode === "100755" ? 0o700 : 0o600 });
  }
}

export function verify(dir, before, scope) {
  const allowed = new Set([...before.keys(), ...scope]);
  const after = new Map();
  function walk(prefix) {
    const stat = lstatSync(join(dir, prefix));
    requireValid(stat.isDirectory());
    const names = readdirSync(join(dir, prefix), { encoding: "buffer" });
    requireValid(names.length > 0);
    for (const name of names) {
      const file = prefix + text(name, 200);
      const path = join(dir, file);
      const item = lstatSync(path);
      if (item.isDirectory()) {
        requireValid([...allowed].some(key => key.startsWith(`${file}/`)));
        walk(`${file}/`);
        continue;
      }
      requireValid(allowed.has(file) && item.isFile() && item.nlink === 1 && item.size <= 524288);
      const mode = before.get(file)?.mode ?? "100644";
      requireValid((item.mode & 0o7111) === (mode === "100755" ? 0o100 : 0));
      if (before.has(file) && !scope.includes(file)) requireValid((item.mode & 0o777) === (mode === "100755" ? 0o700 : 0o600));
      const content = text(readFileSync(path));
      if (content !== before.get(file)?.content) requireValid(scope.includes(file) && content.trim());
      after.set(file, { content, mode });
    }
  }
  walk("");
  for (const file of before.keys()) requireValid(after.has(file));
  return after;
}

// Diff fresh copies of verified bytes, not the worker's filesystem.
export function patch(dir, before, after) {
  materialize(join(dir, "a"), before);
  materialize(join(dir, "b"), after);
  const diff = git(["diff", "--no-index", "--no-prefix", "--no-ext-diff", "--no-textconv",
    "--no-renames", "--text", "--", "a", "b"], dir, 1);
  requireValid(diff.startsWith("diff --git "));
  return diff;
}
