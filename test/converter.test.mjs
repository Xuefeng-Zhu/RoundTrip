import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "csv-parse/sync";
import { inspect } from "../src/witness.mjs";
import { convert, baseline, allText } from "../src/converter.mjs";
import { corpus } from "../src/corpus.mjs";

// inspect() may return { findings } or the findings array itself.
const findingsOf = (result) => result.findings ?? result;

test("corpus shape: unique 18-digit ids, zero-padded zips, zero money, messy notes", () => {
  for (const [seed, rows] of [
    [0, 12],
    [7, 5],
  ]) {
    const records = parse(corpus(seed, rows), { columns: true });
    assert.equal(records.length, rows);

    const ids = records.map((r) => r.order_id);
    assert.ok(
      ids.every((id) => /^\d{18}$/.test(id)),
      ids.join(" "),
    );
    assert.equal(new Set(ids).size, rows);

    assert.ok(records.some((r) => /^0\d+$/.test(r.zip)));
    assert.ok(records.some((r) => Number(r.amount) === 0));

    const notes = records.map((r) => r.note).join("\n");
    for (const needle of [",", '"', "\n", "🎉", "2026"]) {
      assert.ok(notes.includes(needle), `missing ${JSON.stringify(needle)}`);
    }
  }
});

test("convert round-trips the corpus with zero findings", async () => {
  for (const seed of [0, 7]) {
    const csv = corpus(seed);
    const findings = findingsOf(await inspect(csv, await convert(csv)));
    assert.equal(findings.length, 0, JSON.stringify(findings));
  }
});

test("baseline shows order-id collisions", async () => {
  const csv = corpus();
  const findings = findingsOf(await inspect(csv, await baseline(csv)));
  assert.ok(findings.length > 0, JSON.stringify(findings));
  assert.match(JSON.stringify(findings), /collision|collide|duplicate/i);
});

test("allText has nonnumeric money", async () => {
  const csv = corpus();
  const findings = findingsOf(await inspect(csv, await allText(csv)));
  assert.ok(findings.length > 0, JSON.stringify(findings));
  assert.match(JSON.stringify(findings), /non.?numeric|money|amount/i);
});
