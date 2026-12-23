import assert from "node:assert/strict";
import test from "node:test";
import { auditSheet, auditWorkbook, decide } from "../examples/retail.mjs";

function row(number, quantity, price) {
  return {
    number,
    getCell(column) {
      assert.ok(column === 4 || column === 6);
      return { value: column === 4 ? quantity : price };
    },
  };
}
const header = row(1, "Quantity", "UnitPrice");

test("JSON round trips preserve quantity and locate changes across batches", async () => {
  const result = await auditSheet([
    header,
    row(2, 1, 1.25),
    row(3, 0, 0),
    row(4, -7, 0.001),
    row(5, 4, -2.75),
    row(6, 2, 1.125),
  ], 5, 2);
  assert.equal(result.rows, 5);
  assert.deepEqual(result.baseline, { differences: 2, affectedRows: 2 });
  assert.deepEqual(result.repair, { differences: 0, affectedRows: 0 });
  assert.deepEqual(result.witnesses, [
    {
      worksheetRow: 4, quantity: -7, field: "UnitPrice",
      original: 0.001, readBack: 0, preserved: 0.001,
    },
    {
      worksheetRow: 6, quantity: 2, field: "UnitPrice",
      original: 1.125, readBack: 1.13, preserved: 1.125,
    },
  ]);
  assert.equal(decide(result).disposition, "escalate");
  assert.equal(decide(result).repairDisposition, "human_review_only");
});

test("the evidence cap does not cap counts", async () => {
  const rows = Array.from({ length: 11 }, (_, i) => row(i + 2, 3, 0.009));
  const result = await auditSheet([header, ...rows], 11, 3);
  assert.deepEqual(result.baseline, { differences: 11, affectedRows: 11 });
  assert.equal(result.witnesses.length, 8);
  assert.equal(result.witnesses.at(-1).worksheetRow, 9);
});

test("clean is not approval; even signed zero loss fails repair", async () => {
  const clean = await auditSheet([header, row(2, 1, 2.35)], 1);
  assert.equal(decide(clean).disposition, "human_review_only");
  assert.deepEqual(clean.witnesses, []);
  await assert.rejects(auditSheet([header, row(2, 1, -0)], 1), /changed data/);
  clean.repair.differences = 1;
  assert.throws(() => decide(clean), /failed/);
});

test("reject unknown bytes before parsing", async () => {
  await assert.rejects(auditWorkbook(Buffer.alloc(4)), /size/);
  await assert.rejects(auditWorkbook(Buffer.alloc(23715344)), /Unverified/);
});

test("reject malformed, skipped, truncated and nonnumeric rows", async () => {
  await assert.rejects(auditSheet([row(1, "UnitPrice", "Quantity")], 1), /header/);
  await assert.rejects(auditSheet([header, row(3, 1, 1)], 1), /Nonconsecutive/);
  await assert.rejects(auditSheet([header], 1), /length/);
  await assert.rejects(auditSheet([header, row(2, "1", 1)], 1), /numeric/);
  await assert.rejects(auditSheet([header, row(2, 1, Infinity)], 1), /numeric/);
});
