import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const sha256 = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

test("shift verifies morning.html and tolerates a legacy manifest", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "roundtrip-shift-artifact-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const morning = join(dir, "morning.html");
  const manifestFile = join(dir, "manifest.json");
  const readManifest = () => JSON.parse(readFileSync(manifestFile, "utf8"));
  const runShift = () =>
    execFileSync(
      process.execPath,
      [cli, "shift", "--adapter", "json", "--minutes", "0.001", "--out", dir],
      {
        env: { ...process.env, ROUNDTRIP_SONAR_PROJECT: "" },
        stdio: "pipe",
      },
    );

  runShift();
  assert.equal(readManifest()["morning.html"], sha256(morning));
  assert.equal(
    JSON.parse(readFileSync(join(dir, "report.json"), "utf8")).mode,
    "offline",
  );

  runShift();

  writeFileSync(morning, "<!doctype html><p>corrupted</p>\n");
  assert.throws(() => runShift());

  rmSync(morning);
  assert.throws(() => runShift());

  const legacy = readManifest();
  delete legacy["morning.html"];
  writeFileSync(manifestFile, `${JSON.stringify(legacy)}\n`);

  runShift();
  assert.equal(existsSync(morning), false);
  assert.equal(Object.hasOwn(readManifest(), "morning.html"), false);
});
