import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { auditTable } from "../src/adapters/table.mjs";
import { runCrew } from "../src/workflow.mjs";

const digest = "43465a06f2ccf7c8b5bd2892bc7defb52f97487934fe93b16ae4c3936424676d";
const header = ["worksheetRow", "Quantity", "UnitPrice"];

const priceExport = {
  id: "unit_price",
  label: "Unit price JSON",
  extension: "json",
  encode(table, mode) {
    // auditTable supplies a private copy for each export.
    if (mode === "baseline") {
      for (const row of table.slice(1)) row[2] = Number(row[2].toFixed(2));
    }
    return JSON.stringify(table);
  },
  decode: JSON.parse,
};

async function compareBatch(batch, summary) {
  const table = [header, ...batch];
  const baseline = await auditTable(priceExport, table, "baseline");
  const repair = await auditTable(priceExport, table, "repair");
  if (repair.findings.length) throw new Error("Preserving export changed data");

  const affected = new Set();
  for (const { row, field, code, actual } of baseline.findings) {
    if (field !== "UnitPrice" || code !== "VALUE_MISMATCH")
      throw new Error("Unexpected baseline change");
    // Findings are one-based and include the local header. The clean
    // repair audit establishes that its read-back equals the source.
    const [worksheetRow, quantity, original] = table[row - 1];
    affected.add(worksheetRow);
    if (summary.witnesses.length < 8) {
      summary.witnesses.push({
        worksheetRow, quantity, field, original, readBack: actual, preserved: original,
      });
    }
  }
  summary.baseline.differences += baseline.findings.length;
  summary.baseline.affectedRows += affected.size;
  summary.rows += baseline.rows;
}

export async function auditSheet(sheet, expectedRows, batchSize = 4096) {
  const summary = {
    rows: 0,
    baseline: { differences: 0, affectedRows: 0 },
    repair: { differences: 0, affectedRows: 0 },
    witnesses: [],
  };
  let next = 1;
  let batch = [];
  for await (const row of sheet) {
    if (row.number !== next++) throw new Error("Nonconsecutive worksheet rows");
    const quantity = row.getCell(4).value;
    const price = row.getCell(6).value;
    if (row.number === 1) {
      if (quantity !== "Quantity" || price !== "UnitPrice")
        throw new Error("Invalid worksheet header");
      continue;
    }
    if (!Number.isFinite(quantity) || !Number.isFinite(price))
      throw new Error("Invalid numeric cell");
    batch.push([row.number, quantity, price]);
    if (batch.length === batchSize) {
      await compareBatch(batch, summary);
      batch = [];
    }
  }
  if (batch.length) await compareBatch(batch, summary);
  if (next === 1 || summary.rows !== expectedRows)
    throw new Error("Unexpected worksheet length");
  return summary;
}

export async function auditWorkbook(bytes) {
  if (bytes.length !== 23715344) throw new Error("Wrong workbook size");
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("Unverified workbook");
  const stream = Readable.from(bytes, { objectMode: false });
  const workbook = new ExcelJS.stream.xlsx.WorkbookReader(stream, {
    worksheets: "emit",
    sharedStrings: "cache",
    styles: "ignore",
    hyperlinks: "ignore",
  });
  let summary;
  for await (const sheet of workbook) {
    if (summary) throw new Error("Extra worksheet");
    summary = await auditSheet(sheet, 541909);
  }
  if (!summary) throw new Error("Missing worksheet");
  return { sha256: digest, ...summary };
}

export function decide(summary) {
  if (summary.repair.differences !== 0 || summary.repair.affectedRows !== 0)
    throw new Error("Preserving export failed");
  return {
    scope: "Candidate JSON exports: two decimals per unit vs source JS number",
    ...summary,
    disposition: summary.baseline.differences ? "escalate" : "human_review_only",
    repairDisposition: "human_review_only",
  };
}

async function run(file) {
  const dir = await mkdtemp(join(tmpdir(), "roundtrip-retail-"));
  try {
    return await runCrew({
      dir,
      runId: "retail",
      steps: [
        {
          name: "compare",
          async run() {
            try {
              return await auditWorkbook(await readFile(file));
            } catch {
              throw new Error("Workbook verification or audit failed");
            }
          },
        },
        { name: "decide", run: decide },
      ],
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error("Expected one workbook");
    console.log(JSON.stringify(await run(process.argv[2]), null, 2));
  } catch {
    console.error("Retail audit failed. Supply the verified Online Retail.xlsx.");
    process.exitCode = 1;
  }
}
