// Render the bundled night shift evidence as a static morning report.
// Takes no arguments and only touches fixed paths under the repository.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderBriefing } from "../src/briefing.mjs";

const root = join(import.meta.dirname, "..");
const reportFile = join(root, "evidence", "night-9f4edb5", "report.json");
const outDir = join(root, "runs", "morning");
const outFile = join(outDir, "morning.html");

function main() {
  if (process.argv.length !== 2)
    throw new Error("usage: node examples/morning.mjs (no arguments)");
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  const html = renderBriefing(report);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outFile, html, "utf8");
  console.log("Wrote runs/morning/morning.html");
}

try {
  main();
} catch {
  console.error(
    "Could not write the morning report. Check the bundled evidence and rerun without arguments.",
  );
  process.exitCode = 1;
}
