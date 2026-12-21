// A trusted local transformation with a schema unrelated to orders.
import { defineAdapter } from "../src/adapters/index.mjs";
import { auditTable } from "../src/adapters/table.mjs";

const catalog = [
  ["sku", "active", "description", "stock"],
  ["00042", true, "", 8],
  ["00043", false, null, 0],
];

const adapter = defineAdapter({
  id: "catalog",
  label: "Catalog sync",
  extension: "json",
  encode([fields, ...products], mode) {
    const rows =
      mode === "baseline"
        ? products.map(([sku, active, text, stock]) => [
            Number(sku),
            String(active),
            text || null,
            stock,
          ])
        : products;
    return JSON.stringify([fields, ...rows]);
  },
  decode: JSON.parse,
});
for (const mode of ["baseline", "repair"]) {
  const result = await auditTable(adapter, catalog, mode);
  console.log(mode, result);
  if (mode === "repair" && result.findings.length) process.exitCode = 1;
}
