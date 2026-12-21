import { roundTrip } from "./index.mjs";

const isScalar = (v) =>
  v === null ||
  typeof v === "string" ||
  typeof v === "boolean" ||
  (typeof v === "number" && Number.isFinite(v));
const kind = (v) => (v === null ? "null" : typeof v);

function validate(source) {
  if (!Array.isArray(source) || source.length === 0)
    throw new TypeError("Table source must be a non-empty array of rows");
  const header = source[0];
  if (!Array.isArray(header) || header.length === 0)
    throw new TypeError("Table header must be a non-empty array");
  const names = new Set();
  for (const name of header) {
    if (typeof name !== "string" || !name.trim() || names.has(name))
      throw new TypeError("Table header must contain unique non-empty strings");
    names.add(name);
  }
  for (const row of source.slice(1)) {
    if (!Array.isArray(row) || row.length !== header.length)
      throw new TypeError("Table rows must match the header width");
    for (const cell of row)
      if (!isScalar(cell))
        throw new TypeError("Table cells must be finite scalars or null");
  }
  return header;
}

export async function auditTable(adapter, source, mode, policy) {
  const header = validate(source);
  const actual = await roundTrip(
    adapter,
    structuredClone(source),
    mode,
    policy,
  );
  const findings = [];
  const add = (row, col, code, expected, got) =>
    findings.push({
      row,
      field: header[col] ?? String(col),
      code,
      expected,
      actual: got,
    });
  const ah = actual[0];
  if (!Array.isArray(ah)) {
    add(1, 0, "MISSING_ROW", source[0], null);
  } else {
    for (let c = 0; c < Math.max(header.length, ah.length); c++) {
      if (c >= ah.length) add(1, c, "MISSING_COLUMN", header[c], null);
      else if (c >= header.length) add(1, c, "EXTRA_COLUMN", null, ah[c]);
      else if (!Object.is(header[c], ah[c]))
        add(1, c, "HEADER_MISMATCH", header[c], ah[c]);
    }
  }
  for (let r = 1; r < Math.max(source.length, actual.length); r++) {
    const er = source[r],
      ar = actual[r];
    if (!er) add(r + 1, 0, "EXTRA_ROW", null, ar);
    else if (!Array.isArray(ar)) add(r + 1, 0, "MISSING_ROW", er, null);
    else {
      for (let c = 0; c < Math.max(er.length, ar.length); c++) {
        if (c >= ar.length) add(r + 1, c, "MISSING_COLUMN", er[c], null);
        else if (c >= er.length) add(r + 1, c, "EXTRA_COLUMN", null, ar[c]);
        else if (kind(er[c]) !== kind(ar[c]))
          add(r + 1, c, "TYPE_MISMATCH", er[c], ar[c]);
        else if (!Object.is(er[c], ar[c]))
          add(r + 1, c, "VALUE_MISMATCH", er[c], ar[c]);
      }
    }
  }
  return { rows: source.length - 1, findings };
}
