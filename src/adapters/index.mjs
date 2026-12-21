import { jsonAdapter } from "./json.mjs";
import { pandasAdapter } from "./pandas.mjs";
import { baseline, allText, convert, validateSource } from "../converter.mjs";
import { decodeWorkbook, inspectRows } from "../witness.mjs";

const ARTIFACT_NAMES = {
  baseline: "baseline",
  control: "all-text",
  repair: "repaired",
};

export const excelAdapter = {
  id: "exceljs",
  label: "ExcelJS",
  extension: "xlsx",
  encode(csv, mode, policy) {
    if (mode === "baseline") return baseline(csv);
    if (mode === "control") return allText(csv);
    if (mode === "repair") return convert(csv, policy);
    throw new Error(`Unknown ExcelJS encode mode: ${mode}`);
  },
  decode: decodeWorkbook,
};

export function selectAdapters(id = "exceljs") {
  const adapters = [excelAdapter, jsonAdapter, pandasAdapter];
  if (id === "all") return adapters;
  const adapter = adapters.find((item) => item.id === id);
  if (!adapter) throw new Error(`Unknown adapter: ${id}`);
  return [adapter];
}

export function defineAdapter(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    throw new TypeError("Adapter must be an object");
  if (
    typeof obj.id !== "string" ||
    !/^[a-z][a-z0-9_]{0,31}$/.test(obj.id) ||
    obj.id === "all"
  )
    throw new Error(`Invalid adapter id: ${String(obj.id)}`);
  if (
    typeof obj.extension !== "string" ||
    !/^[a-z0-9]{1,10}$/.test(obj.extension)
  )
    throw new Error(`Invalid adapter extension: ${String(obj.extension)}`);
  if (typeof obj.label !== "string" || !obj.label.trim())
    throw new Error("Adapter label is required");
  if (typeof obj.encode !== "function" || typeof obj.decode !== "function")
    throw new TypeError("Adapter encode and decode must be functions");
  return obj;
}

export function artifact(adapter, mode, multi) {
  if (!Object.hasOwn(ARTIFACT_NAMES, mode))
    throw new Error(`Unknown artifact mode: ${mode}`);
  const prefix = multi ? `${adapter.id}/` : "";
  return `${prefix}${ARTIFACT_NAMES[mode]}.${adapter.extension}`;
}

export async function roundTrip(
  adapter,
  source,
  mode,
  policy,
  save,
  multi = false,
) {
  defineAdapter(adapter);
  if (!Object.hasOwn(ARTIFACT_NAMES, mode)) throw new Error("Unknown mode");
  const encoded = await adapter.encode(source, mode, policy);
  if (!Buffer.isBuffer(encoded) && typeof encoded !== "string")
    throw new TypeError("Adapter encode must return a Buffer or string");
  if (save) await save(artifact(adapter, mode, multi), encoded);
  const matrix = await adapter.decode(encoded);
  if (!Array.isArray(matrix) || !matrix.every((row) => Array.isArray(row)))
    throw new TypeError("Adapter decode must return an array of arrays");
  for (const row of matrix) {
    for (const value of row) {
      if (
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "boolean" &&
        !(typeof value === "number" && Number.isFinite(value))
      )
        throw new TypeError(
          "Adapter matrix cells must be finite scalars or null",
        );
    }
  }
  return matrix;
}

export async function auditAdapter(
  adapter,
  csv,
  mode,
  policy,
  save,
  multi = false,
) {
  validateSource(csv);
  const matrix = await roundTrip(adapter, csv, mode, policy, save, multi);
  return inspectRows(csv, matrix);
}
