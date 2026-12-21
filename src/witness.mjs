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
const at = (ws, r, c) => norm(ws.getCell(r, c).value);
const parseCents = (v) => {
  const s = String(v ?? "")
    .trim()
    .replace(/[$,\s]/g, "");
  if (!/^[+-]?\d+(?:\.\d*)?$/.test(s)) return null;
  const neg = s[0] === "-";
  const [whole, dec = ""] = s.replace(/^[+-]/, "").split(".");
  const frac = dec.replace(/0+$/, "");
  if (frac.length > 2) return null;
  const cents = BigInt(whole) * 100n + BigInt((dec + "00").slice(0, 2));
  return neg ? -cents : cents;
};
const add = (f, code, row, field, expected, actual) =>
  f.push({ code, row, field, expected: norm(expected), actual: norm(actual) });

export async function inspect(csvText, buffer) {
  const findings = [];
  const parsed = parse(csvText, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  const csvHeader = parsed[0] ?? [];
  const rows = parsed.slice(1);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) {
    add(findings, "MISSING_SHEET", 1, "sheet", "worksheet", null);
    return { orders: 0, distinctIds: 0, amountsNumeric: false, findings };
  }
  const cols = Math.max(
    HEADERS.length,
    ws.getRow(1).cellCount || 0,
    ws.columnCount || 0,
  );
  for (let c = 1; c <= cols; c++) {
    const expected = HEADERS[c - 1] ?? null;
    const actual = at(ws, 1, c);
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
  const actualCount = Math.max(0, (ws.actualRowCount || 0) - 1);
  if (actualCount !== rows.length)
    add(
      findings,
      "ROW_COUNT_MISMATCH",
      1,
      "row_count",
      rows.length,
      actualCount,
    );
  const ids = [];
  const seenIds = new Set();
  let amountsNumeric = true;
  const total = Math.max(actualCount, rows.length);
  for (let i = 0; i < total; i++) {
    const row = i + 2;
    const exp = rows[i];
    if (!exp) {
      const id = at(ws, row, 1);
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
      order_id: at(ws, row, 1),
      zip: at(ws, row, 2),
      amount: at(ws, row, 3),
      note: at(ws, row, 4),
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
    if (e.note === "") {
      if (a.note !== null && a.note !== "")
        add(findings, "VALUE_MISMATCH", row, "note", e.note, a.note);
    } else if (typeof a.note !== "string")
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
