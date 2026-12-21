import { parse } from "csv-parse/sync";

const CANONICAL_INTEGER = /^(?:0|[1-9]\d*)$/;

function parseOrders(csv) {
  return parse(csv, { columns: true, bom: true });
}

export function makeWire(csv) {
  const records = parseOrders(csv);
  return JSON.stringify(
    records.map((record) =>
      Object.fromEntries(
        Object.entries(record).map(([key, value]) => {
          if (key === "order_id") {
            return [
              key,
              CANONICAL_INTEGER.test(value) ? JSON.rawJSON(value) : value,
            ];
          }
          if (key === "amount") return [key, Number(value)];
          return [key, value];
        }),
      ),
    ),
  );
}

export function repairWire(wire, policy) {
  const records = JSON.parse(wire, (key, value, context) => {
    if (
      key === "order_id" &&
      policy?.order_id === "text" &&
      typeof value === "number" &&
      CANONICAL_INTEGER.test(context.source)
    ) {
      return context.source;
    }
    return value;
  });
  return JSON.stringify(records);
}

function assertScalar(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "string" || type === "number" || type === "boolean") {
    return type;
  }
  throw new Error(`Unsupported JSON field type: ${type}`);
}

export const jsonAdapter = {
  id: "json",
  label: "JavaScript JSON",
  extension: "json",
  encode(csv, mode, policy) {
    if (mode === "baseline") {
      return JSON.stringify(JSON.parse(makeWire(csv)));
    }
    if (mode === "repair") return repairWire(makeWire(csv), policy);
    if (mode === "control") return JSON.stringify(parseOrders(csv));
    throw new Error(`Unknown JSON encode mode: ${mode}`);
  },
  decode(data) {
    const text = Buffer.isBuffer(data) ? data.toString("utf8") : data;
    if (typeof text !== "string") {
      throw new TypeError("JSON decode expects a Buffer or string");
    }
    const records = JSON.parse(
      text.charCodeAt(0) === 0xfeff ? text.slice(1) : text,
    );
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error("JSON wire must be a non-empty array of objects");
    }

    let header;
    const rows = [];
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (
        typeof record !== "object" ||
        record === null ||
        Array.isArray(record)
      ) {
        throw new Error(`JSON record ${index} must be an object`);
      }
      const keys = Object.keys(record);
      if (index === 0) {
        header = keys;
      } else if (
        keys.length !== header.length ||
        keys.some((key, keyIndex) => key !== header[keyIndex])
      ) {
        throw new Error(`Inconsistent JSON keys at record ${index}`);
      }

      const row = [];
      for (const key of header) {
        const value = record[key];
        assertScalar(value);
        row.push(value);
      }
      rows.push(row);
    }

    return [header, ...rows];
  },
};
