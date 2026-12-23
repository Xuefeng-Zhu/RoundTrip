import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REVIEW_REASONS } from "../src/review.mjs";
import { FOLLOW_FILES, verifyBundle } from "./verify-night.mjs";

const ROOT = join(import.meta.dirname, "..");
const IDENTITY = Object.freeze({
  dir: "night-50d7d46",
  label: "50d7d46",
  hasHourlyReport: true,
  runId: "run-mxzq4xyv-4c5902e1",
  revision: "50d7d46d5babba192e2c2a268cc12f893dbb9eec",
  analysisId: "5376cefb-110a-4b34-87d7-ac935017a6ba",
  runtime: Object.freeze({
    crew: "tirion",
    providerProfile: "chatgpt",
    model: "gpt-6.3-astra",
  }),
});
const CSV = "a94ea3e06c0ddb672ec09fada9083c01a905aeb955849550696d628c1293bf88";
const POLICY = "691daaf259acc406f8946b72b22e79dc245c0e335fc6a7bb477ffef925e4a6cf";
const RETAIL = "fc247d1ad7fbe2b0f49bb2fa470d3bc3c64f809f84a4eb1b1ffed2e58f8bae23";
const REASONS = new Set(Object.values(REVIEW_REASONS));

function exactKeys(value, keys) {
  assert(value && typeof value === "object" && !Array.isArray(value));
  const compareKeys = (a, b) => Number(a > b) - Number(a < b);
  assert.deepEqual(Object.keys(value).sort(compareKeys), [...keys].sort(compareKeys));
}

function validateHours(actions, reasons) {
  assert(Array.isArray(actions) && actions.length === 6, "need six actions");
  assert(Array.isArray(reasons) && reasons.length === 6, "need six reasons");
  for (const [i, action] of actions.entries()) {
    if (action === "UNCONFIRMED") {
      assert(REASONS.has(reasons[i]), "invalid unconfirmed reason");
    } else {
      assert(action === "CONTINUE" || action === "INVESTIGATE", "invalid action");
      assert.equal(reasons[i], "none");
    }
  }
}

export function followBundle(edition) {
  exactKeys(edition, [
    "digests", "hourlyActions", "hourlyReasons", "verdict", "reviewerAction",
  ]);
  const { digests, hourlyActions, hourlyReasons, verdict, reviewerAction } = edition;
  exactKeys(digests, FOLLOW_FILES);
  for (const name of FOLLOW_FILES) {
    const hash = digests[name];
    assert(typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash), name);
  }
  assert.equal(digests["original.csv"], CSV);
  assert.equal(digests["proposed-policy.json"], POLICY);
  validateHours(hourlyActions, hourlyReasons);
  // With a passing gate, intact controls and zero remaining discrepancies.
  assert(
    (verdict === "needs_review" && reviewerAction === "INSPECT_POLICY") ||
      (verdict === "blocked" && reviewerAction === "UNCONFIRMED"),
    "invalid final decision",
  );
  return { ...edition, ...IDENTITY };
}

function read(dir, name) {
  const file = join(dir, name);
  assert(lstatSync(file).isFile(), `expected regular file: ${name}`);
  return readFileSync(file);
}

function outputDirectory(parent, name) {
  const dir = join(parent, name);
  if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir);
  assert(lstatSync(dir).isDirectory(), `expected directory: ${name}`);
  return dir;
}

function publish(files) {
  const runs = outputDirectory(ROOT, "runs");
  const out = outputDirectory(runs, "follow-up");
  for (const name of Object.keys(files)) {
    const old = lstatSync(join(out, name), { throwIfNoEntry: false });
    assert(!old || old.isFile(), `unsafe output: ${name}`);
  }
  for (const [name, bytes] of Object.entries(files)) {
    const temp = join(out, `.${randomUUID()}.tmp`);
    writeFileSync(temp, bytes, { flag: "wx" });
    renameSync(temp, join(out, name));
  }
}

async function main() {
  assert.equal(process.argv.length, 2, "usage: node examples/follow-up.mjs");
  const evidence = join(ROOT, "evidence");
  const archive = join(evidence, IDENTITY.dir);
  assert(lstatSync(evidence).isDirectory() && lstatSync(archive).isDirectory());
  const edition = read(archive, "edition.json");
  assert.equal(createHash("sha256").update(edition).digest("hex"), "2492a6edb7782a3fb3c1d1743bc47e7b92be534d9a28216746dd2f2a7fcfb121");
  const bundle = followBundle(JSON.parse(edition));
  const retail = read(evidence, "retail.json");
  assert.equal(createHash("sha256").update(retail).digest("hex"), RETAIL);
  // Publish the same bytes the verifier scanned, without reopening the archive.
  const assets = Object.fromEntries(
    FOLLOW_FILES.map((name) => [name, read(archive, name)]),
  );
  const report = await verifyBundle(bundle, assets);
  const { renderFollow } = await import("./press/follow.mjs");
  const html = renderFollow(report, JSON.parse(retail));
  assert(typeof html === "string" && html.trim(), "empty follow-up page");
  publish({
    ...assets,
    "edition.json": edition,
    "retail.json": retail,
    "index.html": html,
  });
  console.log("Open runs/follow-up/index.html");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
