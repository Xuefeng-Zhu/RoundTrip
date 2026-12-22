import { sweep } from "../src/sweep.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync, spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import ExcelJS from "exceljs";
import { checkGate } from "../src/gate.mjs";
import { convert } from "../src/converter.mjs";
import { inspect } from "../src/witness.mjs";
import { render } from "../src/report.mjs";

const header = "order_id,zip,amount,note\n";
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "roundtrip-qa-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const env = { ...process.env, ROUNDTRIP_SONAR_PROJECT: "" };
const cli = join(import.meta.dirname, "..", "src", "cli.mjs");
const run = (...args) =>
  spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env,
    timeout: 30000,
  });
const json = (dir, name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
async function workbook(data) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  return wb.worksheets[0];
}

test("CLI preserves text, signed cents, and a multiline note in the actual XLSX and rejects changed inputs and artifacts", async (t) => {
  const dir = workspace(t),
    input = join(dir, "input.csv");
  const raw =
    header +
    '000000000000000001,00123,-0.01,"a,b\n上海"\n000000000000000002,00501,999999999999.99,2026-12-21';
  writeFileSync(input, raw);
  const args = ["demo", "--input", input, "--out", dir];
  const first = run(...args);
  assert.equal(first.status, 0, first.stderr);
  const xlsx = join(dir, "repaired.xlsx");
  const sheet = await workbook(readFileSync(xlsx));
  assert.deepEqual(sheet.getRow(2).values.slice(1), [
    "000000000000000001",
    "00123",
    -0.01,
    "a,b\n上海",
  ]);
  assert.deepEqual(sheet.getRow(3).values.slice(1), [
    "000000000000000002",
    "00501",
    999999999999.99,
    "2026-12-21",
  ]);
  const before = readFileSync(join(dir, "events.jsonl"));
  const result = json(dir, "report.json");
  assert.equal(result.control.length, 2);
  assert.deepEqual(result.remaining, []);
  assert.equal(result.verdict, "needs_review");
  assert.match(run(...args).stdout, /already complete/);
  assert.deepEqual(readFileSync(join(dir, "events.jsonl")), before);
  writeFileSync(input, raw + "x");
  assert.match(run(...args).stderr, /input changed/);
  writeFileSync(input, raw);
  writeFileSync(xlsx, "truncated");
  assert.match(run(...args).stderr, /Corrupt completed run/);
});

test("mid-sweep hard stop keeps the same run and progress, locks out concurrent writers and reviews last", async (t) => {
  const dir = workspace(t);
  const args = ["shift", "--out", dir, "--minutes", "0.075"];
  const child = spawn(process.execPath, [cli, ...args], {
    env,
    stdio: "ignore",
  });
  const exit = once(child, "exit");
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  });
  for (let i = 0; i < 500 && !existsSync(join(dir, "sweep.json")); i++)
    await sleep(25);
  const cursor = json(dir, "sweep.json");
  const state = json(dir, "run.json");
  assert.match(run(...args).stderr, /locked by live process/);
  child.kill("SIGKILL");
  assert.equal((await exit)[1], "SIGKILL");
  assert.ok(!existsSync(join(dir, "report.json")));
  const restart = run(...args);
  assert.equal(restart.status, 0, restart.stderr);
  const report = json(dir, "report.json");
  assert.equal(state.runId, report.runId);
  assert.equal(report.shift.orders, report.shift.batches * 512);
  assert.ok(report.shift.elapsedMs >= 4500);
  assert.ok(report.shift.batches > cursor.batches);
  assert.equal(report.shift.remaining, 0);
  const html = readFileSync(join(dir, "report.html"), "utf8");
  assert.match(html, /Morning report/);
  assert.match(html, /ExcelJS audit/);
  assert.match(html, /No hourly checks were recorded for this shift/);
  const events = readFileSync(join(dir, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(events.find((e) => e.type === "resumed").step, "sweep");
  assert.deepEqual(
    events.filter((e) => e.type === "step-start").map((e) => e.step),
    ["scan", "scout", "repair", "verify", "sweep", "sweep", "review"],
  );
  const seeds = events.filter((e) => e.type === "batch").map((e) => e.seed);
  assert.equal(seeds.length, new Set(seeds).size);
});

test("refuses malformed state and a cursor with negative progress", async (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, "run.json"), "{");
  writeFileSync(
    join(dir, "sweep.json"),
    JSON.stringify({
      lastHour: 0,
      nextSeed: 1000,
      orders: 0,
      batches: 0,
      elapsedMs: -1,
      losses: 0,
      remaining: 0,
      startedMs: Date.now(),
    }),
  );
  await assert.rejects(sweep({ dir, minutes: 1 }), /Invalid sweep cursor/);
  assert.match(run("demo", "--out", dir).stderr, /unreadable run state/);
});
test("invalid headers and ambiguous monetary values fail before a repaired workbook is issued", async () => {
  for (const value of [
    "-0",
    "-0.00",
    "1e6",
    "1.234",
    "1000000000000",
    "+2",
    " 2",
    "12.",
    "",
    "00.50",
  ]) {
    await assert.rejects(
      convert(header + "1,00000," + value + ",note"),
      /decimal/,
    );
  }
  await assert.rejects(
    convert("zip,order_id,amount,note\n00000,1,1,a"),
    /header/,
  );
  await assert.rejects(convert(header), /Missing orders/);
});
test("witness catches a cent lost and duplicate IDs even when data types look correct", async () => {
  const raw = header + "AA,00123,1.00,foo\nAA,00501,0.01,bar";
  const sheet = await workbook(await convert(raw));
  sheet.getCell("C2").value = 0.99;
  const result = await inspect(raw, await sheet.workbook.xlsx.writeBuffer());
  assert.deepEqual(
    result.findings.map((f) => f.code),
    ["VALUE_MISMATCH", "DUPLICATE_ORDER_ID"],
  );
});
test("HTML keeps untrusted text inert even inside the embedded JSON", () => {
  const text = "</script><em>sample</em>";
  const report = render(
    {
      review: text,
      findings: [{ field: "note", expected: text, actual: "test" }],
    },
    [],
  );
  assert.ok(!report.includes(text));
  assert.ok(report.includes("&lt;em&gt;sample"));
});
test("gate is tied to the exact analysis of main and closed on error or mismatch", async () => {
  const revision = "abcde".repeat(8),
    project = "org_app";
  let calls = 0;
  const request = async (url) => {
    calls++;
    const query = new URL(url).searchParams;
    if (query.has("project")) {
      assert.equal(query.get("branch"), "main");
      return Response.json({ analyses: [{ revision, key: "analysis-1" }] });
    }
    assert.equal(query.get("analysisId"), "analysis-1");
    return Response.json({ projectStatus: { status: "OK" } });
  };
  assert.equal(
    (await checkGate(project, "d".repeat(40), request)).status,
    "UNVERIFIED",
  );
  assert.equal(calls, 1);
  assert.equal((await checkGate(project, revision, request)).status, "OK");
  assert.equal(calls, 3);
  assert.equal(
    (
      await checkGate(project, revision, () => {
        throw new Error("offline");
      })
    ).status,
    "UNVERIFIED",
  );
  assert.equal((await checkGate(null, revision, request)).status, "UNCHECKED");
});

import { decideReview } from "../src/pipeline.mjs";
test("reviewer cannot override an unchecked gate, negative control or a regression", () => {
  const summary = {
    sonar: "UNCHECKED",
    repaired: { counts: { findings: 0 } },
    allTextNegativeControl: {
      expectedNumericTypeFailures: 12,
      observedNumericTypeFailures: 12,
    },
  };
  assert.equal(decideReview(summary, "Outcome: pass.").verdict, "blocked");
  assert.equal(decideReview(summary, "CHECK_SONAR").verdict, "needs_review");
  assert.equal(
    decideReview({ ...summary, sonar: "ERROR" }, "CHECK_SONAR").verdict,
    "blocked",
  );
  assert.equal(
    decideReview(
      { ...summary, sonar: "OK", shift: { remaining: 1 } },
      "INSPECT_POLICY",
    ).verdict,
    "blocked",
  );
  summary.allTextNegativeControl.observedNumericTypeFailures = 1;
  assert.equal(decideReview(summary, "INVESTIGATE").verdict, "blocked");
});

test("witness ignores trailing fractional zeros but catches sub-cent values", async () => {
  const raw = header + "AB,00501,12.30,paid";
  const sheet = await convert(raw);
  const check = (amount) => inspect(raw.replace("12.30", amount), sheet);
  assert.deepEqual((await check("12.30000")).findings, []);
  assert.equal((await check("12.30001")).findings[0].field, "amount");
});

test("download names retain internal separators and strip padding", () => {
  const filename = (runId) =>
    render({ runId }, []).match(/data-filename="([^"]+)"/)[1];
  assert.equal(filename("--qa / 01--"), "roundtrip-qa-01.json");
  assert.equal(filename("----"), "roundtrip-report.json");
});
