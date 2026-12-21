import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corpus } from "../src/corpus.mjs";
import {
  selectAdapters,
  auditAdapter,
  defineAdapter,
} from "../src/adapters/index.mjs";
import { jsonAdapter, makeWire, repairWire } from "../src/adapters/json.mjs";
import { pandasAdapter } from "../src/adapters/pandas.mjs";
import { auditTable } from "../src/adapters/table.mjs";
import { buildSteps, decideReview } from "../src/pipeline.mjs";
import { renderComparison } from "../src/comparison.mjs";
import { sweep } from "../src/sweep.mjs";

const policy = {
  order_id: "text",
  zip: "text",
  amount: "decimal",
  note: "text",
};
const csv = corpus();
const header = "order_id,zip,amount,note\n";
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "roundtrip-adapter-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("the JSON wire has exact number tokens and the repair recovers both source IDs", async () => {
  const wire = makeWire(csv);
  assert.ok(wire.includes('"order_id":123456789012345678,'));
  const [a, b] = JSON.parse(wire);
  assert.equal(a.order_id, b.order_id);
  const rows = JSON.parse(repairWire(wire, policy));
  assert.equal(rows[0].order_id, "123456789012345678");
  assert.equal(rows[1].order_id, "123456789012345679");
  assert.equal(rows[0].amount, 0);
  const mixed =
    header + "0004,00501,1.10,NA\n9007199254740993,00123,0,NULL\nABC,00123,-1,";
  const baseline = await auditAdapter(jsonAdapter, mixed, "baseline");
  assert.ok(
    baseline.findings.some((f) => f.row === 3 && f.actual === 9007199254740992),
  );
  assert.deepEqual(
    (await auditAdapter(jsonAdapter, mixed, "repair", policy)).findings,
    [],
  );
});
test("Pandas infers ZIP numbers and missing note values, explicit types preserve all of them", async () => {
  const r = await auditAdapter(pandasAdapter, csv, "baseline");
  assert.ok(r.findings.some((f) => f.expected === "00501" && f.actual === 501));
  assert.deepEqual(
    r.findings
      .filter((f) => f.actual === null && f.field === "note")
      .map((f) => f.expected),
    ["NA", "", "NULL"],
  );
  assert.equal(r.distinctIds, 12);
  assert.deepEqual(
    (await auditAdapter(pandasAdapter, csv, "repair", policy)).findings,
    [],
  );
});
test("all adapters reject bad amounts before invoking a converter", async () => {
  for (const a of selectAdapters("all")) {
    await assert.rejects(
      auditAdapter(a, header + "A,00123,1e2,x", "baseline"),
      /decimal/,
    );
  }
  assert.throws(() => selectAdapters("guess"), /Unknown adapter/);
  assert.throws(
    () => defineAdapter({ ...jsonAdapter, id: "../other" }),
    /Invalid adapter id/,
  );
  assert.throws(
    () => buildSteps({ adapters: [jsonAdapter, jsonAdapter] }),
    /unique/,
  );
});
test("custom table transformations protect source values and distinguish shape, nulls and types", async () => {
  const src = [
    ["sku", "active", "note"],
    ["002", true, ""],
    ["003", false, null],
  ];
  const adapter = defineAdapter({
    id: "products",
    label: "Catalog",
    extension: "json",
    encode: async (rows) => {
      rows[1] = [2, "true", null];
      rows[2].pop();
      return JSON.stringify(rows);
    },
    decode: JSON.parse,
  });
  const r = await auditTable(adapter, src, "baseline");
  assert.equal(src[1][0], "002");
  assert.deepEqual(
    r.findings.map((f) => f.code),
    ["TYPE_MISMATCH", "TYPE_MISMATCH", "TYPE_MISMATCH", "MISSING_COLUMN"],
  );
  assert.deepEqual(
    (await auditTable({ ...adapter, encode: JSON.stringify }, src, "repair"))
      .findings,
    [],
  );
  await assert.rejects(auditTable(adapter, [["a", "a"]], "baseline"), /unique/);
  await assert.rejects(
    auditTable(
      { ...adapter, decode: () => [["sku"], [Infinity]] },
      src,
      "baseline",
    ),
    /finite/,
  );
});
test("one bad control blocks approval even if aggregate counts match", () => {
  const r = decideReview({
    sonar: "OK",
    repaired: { counts: { findings: 0 } },
    allTextNegativeControl: {
      observedNumericTypeFailures: 4,
      expectedNumericTypeFailures: 4,
      perAdapter: [
        { observed: 1, expected: 2 },
        { observed: 3, expected: 2 },
      ],
    },
  });
  assert.equal(r.verdict, "blocked");
});
test("comparison escapes untrusted CSV text and embeds a safe JSON payload", () => {
  const x = "</script><i>sample</i>";
  const r = {
    source: x,
    diagnosis: x,
    pipelines: [
      {
        id: "json",
        label: x,
        before: {
          orders: 1,
          findings: [{ row: 2, field: "order_id", expected: x, actual: 5 }],
        },
        after: { findings: [] },
        control: [],
      },
    ],
  };
  const html = renderComparison(r, []);
  assert.ok(!html.includes(x));
  assert.ok(html.includes("&lt;i&gt;sample"));
});
test("aggregate command saves artifacts, rejects changed adapters and detects damaged files", (t) => {
  const dir = temporary(t);
  const cli = (adapter) =>
    spawnSync(
      process.execPath,
      ["src/cli.mjs", "demo", "--out", dir, "--adapter", adapter],
      {
        encoding: "utf8",
        timeout: 60000,
        env: { ...process.env, ROUNDTRIP_SONAR_PROJECT: "" },
      },
    );
  const first = cli("all");
  assert.equal(first.status, 0, first.stderr);
  const report = JSON.parse(readFileSync(join(dir, "report.json")));
  assert.equal(report.verdict, "needs_review");
  assert.deepEqual(
    report.pipelines.map((p) => p.id),
    ["exceljs", "json", "pandas"],
  );
  for (const p of report.pipelines) {
    assert.equal(p.after.distinctIds, 12);
    assert.deepEqual(p.after.findings, []);
    assert.equal(p.control.length, 12);
  }
  assert.match(cli("json").stderr, /different arguments/);
  assert.match(cli("all").stdout, /already complete/);
  writeFileSync(join(dir, "pandas/repaired.json"), "[]");
  assert.match(cli("all").stderr, /Corrupt completed run/);
});
test("sweep credits each input batch once, resumes with consistent totals and refuses incompatible cursors", async (t) => {
  const dir = temporary(t);
  const opts = { dir, policy, minutes: 0.001, adapters: selectAdapters("all") };
  const r = await sweep(opts);
  assert.equal(r.orders, r.batches * 512);
  assert.deepEqual(Object.keys(r.perAdapter), ["exceljs", "json", "pandas"]);
  assert.equal(r.remaining, 0);
  assert.equal(r.perAdapter.pandas.losses, 0);
  assert.ok(r.perAdapter.pandas.baselineFindings > 0);
  assert.deepEqual((await sweep(opts)).perAdapter, r.perAdapter);
  await assert.rejects(
    sweep({ ...opts, adapters: [jsonAdapter] }),
    /Invalid sweep/,
  );
  const path = join(dir, "sweep.json");
  const cursor = JSON.parse(readFileSync(path));
  cursor.perAdapter.json.remaining = 1;
  writeFileSync(path, JSON.stringify(cursor));
  await assert.rejects(sweep(opts), /Invalid sweep/);
});
