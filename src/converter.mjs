import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";

const HEADER = ["order_id", "zip", "amount", "note"];
const TYPES = new Set(["text", "decimal"]);
const DEFAULT_POLICY = {
  order_id: "text",
  zip: "text",
  amount: "decimal",
  note: "text",
};
const DECIMAL = /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

function validateHeader(header) {
  const keys = [...header];
  if (
    keys.length !== HEADER.length ||
    HEADER.some((key, index) => keys[index] !== key) ||
    new Set(keys).size !== keys.length
  ) {
    throw new Error(`Unexpected CSV header: ${keys.join(",")}`);
  }
  return keys;
}

function validatePolicy(policy) {
  if (!policy || typeof policy !== "object" || Array.isArray(policy))
    throw new Error("Policy must be an object");
  const keys = Object.keys(policy);
  if (
    keys.length !== HEADER.length ||
    !HEADER.every((key) => Object.hasOwn(policy, key))
  ) {
    throw new Error("Policy must map exactly order_id, zip, amount, note");
  }
  for (const key of HEADER) {
    if (!TYPES.has(policy[key]))
      throw new Error(`Invalid policy type for ${key}`);
  }
  return policy;
}

function parseDecimal(value, row, column) {
  if (
    typeof value !== "string" ||
    !DECIMAL.test(value) ||
    /^-0(?:\.0{1,2})?$/.test(value)
  ) {
    throw new Error(
      `Invalid decimal at row ${row} column ${column}: ${JSON.stringify(value)}`,
    );
  }
  const amount = Number(value);
  if (!Number.isSafeInteger(Math.round(amount * 100))) {
    throw new Error(
      `Unsafe decimal at row ${row} column ${column}: ${JSON.stringify(value)}`,
    );
  }
  return amount;
}

export async function baseline(csvText) {
  const workbook = new ExcelJS.Workbook();
  await workbook.csv.read(Readable.from([Buffer.from(csvText)]));
  return workbook.xlsx.writeBuffer();
}

export async function allText(csvText) {
  const workbook = new ExcelJS.Workbook();
  await workbook.csv.read(Readable.from([Buffer.from(csvText)]), {
    map: (s) => s,
  });
  return workbook.xlsx.writeBuffer();
}

export function validateSource(csvText, policy = DEFAULT_POLICY) {
  const types = validatePolicy(policy);
  let header;
  const records = parse(csvText, {
    bom: true,
    columns: (names) => (header = validateHeader(names)),
  });
  if (!records.length) throw new Error("Missing orders");
  const rows = records.map((record, index) =>
    header.map((column) =>
      types[column] === "decimal"
        ? parseDecimal(record[column], index + 2, column)
        : record[column],
    ),
  );
  return { header, rows };
}

export async function convert(csvText, policy = DEFAULT_POLICY) {
  const { header, rows } = validateSource(csvText, policy);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Sheet1");
  sheet.addRow(header);
  sheet.addRows(rows);
  return workbook.xlsx.writeBuffer();
}
