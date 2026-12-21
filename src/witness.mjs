import { parse } from "csv-parse/sync";
import ExcelJS from "exceljs";

const HEADERS = ["order_id", "zip", "amount", "note"];
const norm = (v) => {
  if (v == null) return null;
  if (typeof v !== "object")
    return typeof v === "number" && Number.isNaN(v) ? null : v;
  if (v instanceof Date) return v.toISOString();
  if ("result" in v) return norm(v.result);
  if (Array.isArray(v.richText))
    return v.richText.map((x) => x.text ?? "").join("");
  if ("text" in v) return norm(v.text);
  if ("error" in v) return String(v.error);
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};
const cell = (row, c) => (Array.isArray(row) ? norm(row[c - 1]) : null);
const parseCents = (v) => {
  const s = String(v ?? "")
    .trim()
    .replace(/[$,\s]/g, "");
  if (!/^[+-]?\d+(?:\.\d*)?$/.test(s)) return null;
  const neg = s[0] === "-";
  const [whole, dec = ""] = s.replace(/^[+-]/, "").split(".");
  if (/[1-9]/.test(dec.slice(2))) return null;
  const cents = BigInt(whole) * 100n + BigInt((dec + "00").slice(0, 2));
  return neg ? -cents : cents;
};
const add = (f, code, row, field, expected, actual) =>
  f.push({ code, row, field, expected: norm(expected), actual: norm(actual) });

export async function decodeWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rowCount = Math.max(1, ws.rowCount || 0);
  const matrix = [];
  for (let r = 1; r <= rowCount; r++) {
    const row = ws.getRow(r);
    const width = Math.max(HEADERS.length, row.cellCount || 0);
    const values = [];
    for (let c = 1; c <= width; c++) {
      const source = ws.findCell(r, c);
      let value = norm(source?.value);
      if (r > 1 && c === HEADERS.length && source && value === null) value = "";
      values.push(value);
    }
    matrix.push(values);
  }
  return matrix;
}

export function inspectRows(csvText, matrix) {
  const findings = [];
  const parsed = parse(csvText, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  const csvHeader = parsed[0] ?? [];
  const csvRows = parsed.slice(1);
  const matrixRows = Array.isArray(matrix) ? matrix : [];
  const headerRow = matrixRows[0];
  if (!Array.isArray(headerRow)) {
    add(findings, "MISSING_SHEET", 1, "sheet", "worksheet", null);
    return { orders: 0, distinctIds: 0, amountsNumeric: false, findings };
  }
  const rows = matrixRows.slice(1);
  const cols = Math.max(HEADERS.length, headerRow.length || 0);
  for (let c = 1; c <= cols; c++) {
    const expected = HEADERS[c - 1] ?? null;
    const actual = cell(headerRow, c);
    if (actual !== expected)
      add(findings, "HEADER_MISMATCH", 1, `header:${c}`, expected, actual);
  }
  if (
    csvHeader.length !== HEADERS.length ||
    HEADERS.some((h, i) => csvHeader[i] !== h)
  ) {
    for (let c = 1; c <= Math.max(HEADERS.length, csvHeader.length); c++) {
      if ((HEADERS[c - 1] ?? null) !== (csvHeader[c - 1] ?? null)) {
        add(
          findings,
          "HEADER_MISMATCH",
          1,
          `csv:header:${c}`,
          HEADERS[c - 1] ?? null,
          csvHeader[c - 1] ?? null,
        );
      }
    }
    return { orders: 0, distinctIds: 0, amountsNumeric: false, findings };
  }
  const actualCount = rows.length;
  if (actualCount !== csvRows.length)
    add(
      findings,
      "ROW_COUNT_MISMATCH",
      1,
      "row_count",
      csvRows.length,
      actualCount,
    );
  const checkExtra = (row, values, prefix = "") => {
    if (!Array.isArray(values) || values.length <= HEADERS.length) return;
    for (let c = HEADERS.length + 1; c <= values.length; c++) {
      const value = norm(values[c - 1]);
      add(findings, "EXTRA_COLUMN", row, `${prefix}column:${c}`, null, value);
    }
  };
  const ids = [];
  const seenIds = new Set();
  let amountsNumeric = true;
  const total = Math.max(actualCount, csvRows.length);
  for (let i = 0; i < total; i++) {
    const row = i + 2;
    const exp = csvRows[i];
    const actualRow = rows[i];
    if (exp) checkExtra(row, exp, "csv:");
    if (actualRow != null) checkExtra(row, actualRow);
    if (!exp) {
      const id = cell(actualRow, 1);
      const extraKey = id == null ? null : String(id);
      if (extraKey != null) {
        if (seenIds.has(extraKey))
          add(
            findings,
            "DUPLICATE_ORDER_ID",
            row,
            "order_id",
            extraKey,
            extraKey,
          );
        else seenIds.add(extraKey);
        ids.push(extraKey);
      }
      add(findings, "EXTRA_ROW", row, "row", null, id);
      continue;
    }
    const e = {
      order_id: String(exp[0] ?? ""),
      zip: String(exp[1] ?? ""),
      cents: parseCents(exp[2]),
      note: exp[3] ?? "",
    };
    if (i >= actualCount) {
      add(findings, "MISSING_ROW", row, "row", e.order_id, null);
      continue;
    }
    const a = {
      order_id: cell(actualRow, 1),
      zip: cell(actualRow, 2),
      amount: cell(actualRow, 3),
      note: cell(actualRow, 4),
    };
    if (typeof a.order_id !== "string")
      add(findings, "TYPE_MISMATCH", row, "order_id", e.order_id, a.order_id);
    else if (a.order_id !== e.order_id)
      add(findings, "VALUE_MISMATCH", row, "order_id", e.order_id, a.order_id);
    if (typeof a.zip !== "string")
      add(findings, "TYPE_MISMATCH", row, "zip", e.zip, a.zip);
    else if (a.zip !== e.zip)
      add(findings, "VALUE_MISMATCH", row, "zip", e.zip, a.zip);
    const srcAmount = exp[2] ?? "";
    if (typeof a.amount !== "number" || !Number.isFinite(a.amount)) {
      amountsNumeric = false;
      add(findings, "TYPE_MISMATCH", row, "amount", srcAmount, a.amount);
    } else if (e.cents == null || a.amount !== Number(e.cents) / 100) {
      add(findings, "VALUE_MISMATCH", row, "amount", srcAmount, a.amount);
    }
    if (typeof a.note !== "string")
      add(findings, "TYPE_MISMATCH", row, "note", e.note, a.note);
    else if (a.note !== e.note)
      add(findings, "VALUE_MISMATCH", row, "note", e.note, a.note);
    const key = a.order_id == null ? null : String(a.order_id);
    if (key != null) {
      if (seenIds.has(key))
        add(findings, "DUPLICATE_ORDER_ID", row, "order_id", e.order_id, key);
      else seenIds.add(key);
      ids.push(key);
    }
  }
  return {
    orders: actualCount,
    distinctIds: new Set(ids).size,
    amountsNumeric,
    findings,
  };
}

export async function inspect(csvText, buffer) {
  return inspectRows(csvText, await decodeWorkbook(buffer));
}
