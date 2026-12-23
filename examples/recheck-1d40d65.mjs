// A separate, retrospective record for this published edition only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createCrew } from "../src/agents.mjs";
import { runHourlyReview } from "../src/sweep.mjs";
import { finalSummary, runFinalReview } from "../src/pipeline.mjs";

const digest =
  "61404310bd6555f7f214a9f20403258f58c9a2a38f8d2abe7a24c2ab5acd61f0";

export async function recheck(bytes, ask) {
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("Expected the original 1d40d65 report.json");
  const report = JSON.parse(bytes);
  const record = {
    kind: ask ? "retrospective" : "preview-only",
    runId: report.runId,
    sourceSha256: digest,
    checkedAt: new Date().toISOString(),
    originalVerdict: report.verdict,
    originalFinalAction: report.reviewerAction,
    originalFinalReason: "unknown",
    hours: [],
  };
  for (const row of report.hourlyReviews) {
    if (row.review !== "UNCONFIRMED" || row.reason !== "unavailable") continue;
    const item = {
      hour: row.hour,
      orders: row.orders,
      remaining: row.remaining,
    };
    record.hours.push(item);
    if (!ask) continue;
    item.recheck = await runHourlyReview({
      hour: row.hour,
      totals: row,
      hourlyReview: ask,
    });
    if (
      [
        "payment-required",
        "access-denied",
        "missing-key",
        "rate-limited",
      ].includes(item.recheck.reason)
    ) {
      record.stopped = item.recheck.reason;
      return record;
    }
  }
  const summary = finalSummary(
    report.pipelines,
    report.shift,
    report.gate.status,
  );
  record.final = {
    orders: summary.shift.orders,
    remaining: summary.shift.remaining,
    sonarAtRun: summary.sonar,
  };
  if (ask) {
    const { reviewerAction, review } = await runFinalReview(summary, ask);
    record.final.recheck = { reviewerAction, ...review };
  }
  return record;
}

if (import.meta.main) {
  const [file, flag, ...extra] = process.argv.slice(2);
  if (!file || (flag !== undefined && flag !== "--live") || extra.length)
    throw new Error(
      "Usage: node examples/recheck-1d40d65.mjs report.json [--live]",
    );
  let crew;
  const ask = (input) => (crew ??= createCrew()).review(input);
  const record = await recheck(readFileSync(file), flag ? ask : undefined);
  console.log(JSON.stringify(record, null, 2));
  if (
    record.stopped ||
    record.hours.some((row) => row.recheck?.review === "UNCONFIRMED") ||
    record.final?.recheck?.reviewerAction === "UNCONFIRMED"
  )
    process.exitCode = 1;
}
