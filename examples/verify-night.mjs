import { createReadStream, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
const ADAPTERS = ["exceljs", "json", "pandas"];
const COUNT_KEYS = ["baselineFindings", "losses", "remaining"];
const TOTAL_KEYS = ["batches", "orders", "losses", "remaining"];
const BATCH_SIZE = 512,
  SAMPLE_SIZE = 12,
  START_SEED = 1000,
  HOURS = 6,
  MS_PER_HOUR = 3600000;
const REVIEWS = new Set(["CONTINUE", "INVESTIGATE", "UNCONFIRMED"]);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const validTime = (value) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const isSha = (value) => /^[0-9a-f]{40}$/i.test(value ?? "");
function check(ok, message) {
  if (!ok) throw new Error(message);
}
const hasAdapters = (ids) =>
  ids.length === ADAPTERS.length &&
  new Set(ids).size === ADAPTERS.length &&
  ADAPTERS.every((id) => ids.includes(id));
function requireCounts(obj, keys, label) {
  for (const key of keys)
    check(
      isCount(obj?.[key]),
      `${label}.${key} must be a non-negative integer`,
    );
}
function validateStatic(run, report) {
  const rev = run?.config?.revision;
  check(
    run.config.live === true &&
      run.config.adapter === "all" &&
      run.config.command === "shift",
    "expected a live all-adapter shift",
  );
  check(
    run.config.project === report.gate?.project &&
      run.config.project === "Xuefeng-Zhu_RoundTrip",
    "Sonar project mismatch",
  );
  check(
    typeof run?.runId === "string" && run.runId && report?.runId === run.runId,
    "runId mismatch",
  );
  check(
    report?.status === "complete" && report.mode === "live",
    "report must be live and complete",
  );
  check(
    isSha(rev) && report.revision === rev && report.gate?.revision === rev,
    "revision mismatch",
  );
  check(
    report.gate?.status === "OK" && report.gate.analysisId?.length > 0,
    "gate OK/analysisId required",
  );
  check(
    Array.isArray(report.pipelines) &&
      hasAdapters(report.pipelines.map((p) => p?.id)),
    "pipeline adapters invalid",
  );
  validateSamples(report.pipelines);
  validateShift(report.shift);
  check(
    typeof report.reviewerAction === "string" &&
      typeof report.verdict === "string",
    "reviewerAction/verdict missing",
  );
}
function validateSamples(pipelines) {
  for (const p of pipelines) {
    const label = `pipeline ${p?.id}`,
      after = p?.after;
    const ok =
      after?.amountsNumeric &&
      after?.distinctIds === SAMPLE_SIZE &&
      Array.isArray(after.findings) &&
      after.findings.length === 0;
    check(
      ok,
      `${label}: after needs ${SAMPLE_SIZE} distinct IDs and 0 findings`,
    );
    check(
      Array.isArray(p?.control) && p.control.length === SAMPLE_SIZE,
      `${label}: control length invalid`,
    );
  }
}
function validateShift(shift) {
  check(shift && typeof shift === "object", "report.shift missing");
  requireCounts(shift, TOTAL_KEYS, "report.shift");
  check(
    shift.remaining === 0 && shift.orders === shift.batches * BATCH_SIZE,
    "shift remaining/orders mismatch",
  );
  check(
    shift.perAdapter && hasAdapters(Object.keys(shift.perAdapter)),
    "shift perAdapter adapters invalid",
  );
  for (const id of ADAPTERS)
    requireCounts(shift.perAdapter[id], COUNT_KEYS, `shift.perAdapter.${id}`);
  for (const id of ADAPTERS)
    check(
      shift.perAdapter[id].remaining === 0,
      `shift.perAdapter.${id}.remaining must be 0`,
    );
}
const initialState = (runId) => ({
  runId,
  batches: 0,
  orders: 0,
  losses: 0,
  remaining: 0,
  perAdapter: Object.fromEntries(
    ADAPTERS.map((id) => [
      id,
      { baselineFindings: 0, losses: 0, remaining: 0 },
    ]),
  ),
  hourly: [],
  pendingHour: null,
  completed: 0,
  firstTs: null,
  lastTs: null,
});
function acceptHourlyEvent(state, event) {
  check(
    event.hour === state.hourly.length + 1 &&
      event.hour <= HOURS &&
      REVIEWS.has(event.review),
    "bad hourly review",
  );
  requireCounts(event, TOTAL_KEYS, `hourly-review hour ${event.hour}`);
  state.pendingHour = event;
}
function applyBatch(state, event) {
  check(
    event.seed === START_SEED + state.batches && event.orders === BATCH_SIZE,
    "seed/orders mismatch",
  );
  requireCounts(
    event,
    ["orders", "losses", "remaining"],
    `batch ${event.seed}`,
  );
  check(
    Array.isArray(event.checks) && hasAdapters(event.checks.map((c) => c?.id)),
    "batch adapters invalid",
  );
  let losses = 0,
    remaining = 0;
  for (const item of event.checks) {
    requireCounts(item, COUNT_KEYS, `batch ${event.seed} adapter ${item.id}`);
    for (const key of COUNT_KEYS) state.perAdapter[item.id][key] += item[key];
    losses += item.losses;
    remaining += item.remaining;
  }
  check(
    event.losses === losses &&
      event.remaining === remaining &&
      event.remaining === 0,
    "batch totals mismatch",
  );
  state.batches += 1;
  state.orders += event.orders;
  state.losses += losses;
  state.remaining += remaining;
  state.lastTs = Date.parse(event.ts);
  state.firstTs ??= state.lastTs;
  if (state.pendingHour) {
    for (const key of TOTAL_KEYS)
      check(
        state.pendingHour[key] === state[key],
        "hourly snapshot totals mismatch",
      );
    state.hourly.push(state.pendingHour);
    state.pendingHour = null;
  }
}
function processEvent(event, state) {
  check(
    event?.runId === state.runId && validTime(event.ts),
    "event runId/timestamp invalid",
  );
  check(
    !state.completed && !["step-error", "failed"].includes(event.type),
    "unexpected event after completion or failed step",
  );
  if (state.pendingHour)
    check(event.type === "batch", "hourly-review must precede its batch");
  if (event.type === "batch") applyBatch(state, event);
  else if (event.type === "completed") state.completed += 1;
  else if (event.type === "hourly-review") acceptHourlyEvent(state, event);
}
async function scanEvents(file, state) {
  const stream = createReadStream(file);
  const input = stream.pipe(createGunzip());
  stream.on("error", (error) => input.destroy(error));
  for await (const line of createInterface({ input, crlfDelay: Infinity }))
    if (line.trim()) processEvent(JSON.parse(line), state);
}
function compareTotals(state, shift) {
  for (const key of TOTAL_KEYS)
    check(state[key] === shift[key], `shift.${key} mismatch`);
  for (const id of ADAPTERS)
    for (const key of COUNT_KEYS)
      check(
        state.perAdapter[id][key] === shift.perAdapter[id][key],
        `shift.perAdapter.${id}.${key} mismatch`,
      );
  check(
    state.remaining === 0 && state.orders === state.batches * BATCH_SIZE,
    "cumulative totals invalid",
  );
}
function reviewText(value, reason) {
  if (value !== "UNCONFIRMED") return String(value ?? "—");
  return reason
    ? `UNCONFIRMED (explicitly uncertain, reason=${reason})`
    : "UNCONFIRMED";
}
function printReport(dir, run, report, state) {
  const uncertain =
    report.reviewerAction === "UNCONFIRMED" ||
    state.hourly.some((h) => h.review === "UNCONFIRMED");
  const per = ADAPTERS.map(
    (id) =>
      `${id} ${COUNT_KEYS.map((k) => k + "=" + state.perAdapter[id][k]).join(" ")}`,
  ).join("; ");
  const hours = state.hourly
    .map((h) => `hour ${h.hour}=${reviewText(h.review, h.reason)}`)
    .join("; ");
  const span = ((state.lastTs - state.firstTs) / MS_PER_HOUR).toFixed(2);
  console.log(
    `Evidence: ${dir}\nRun ID: ${run.runId}\nRevision SHA: ${run.config.revision}`,
  );
  console.log(
    `Sonar analysis ID: ${report.gate.analysisId} (report.json gate OK; no live Sonar check)`,
  );
  console.log(
    `Batches=${state.batches} orders=${state.orders} losses=${state.losses} remaining=${state.remaining} span=${span}h`,
  );
  console.log(`Per-adapter: ${per}\nHourly reviews: ${hours}`);
  console.log(
    `reviewerAction: ${reviewText(report.reviewerAction)}; verdict: ${report.verdict}`,
  );
  const result = uncertain
    ? "Batch totals match. Unconfirmed hourly checks require human review."
    : "local consistency checks passed";
  console.log(`Result: ${result}`);
  console.log(
    "This checks local consistency only. Review the original artifacts before adoption.",
  );
}
async function main() {
  const dir = process.argv[2];
  check(
    typeof dir === "string" && dir.length > 0,
    "usage: node examples/verify-night.mjs <run-dir>",
  );
  const run = readJson(join(dir, "run.json")),
    report = readJson(join(dir, "report.json"));
  validateStatic(run, report);
  const state = initialState(run.runId);
  await scanEvents(join(dir, "events.jsonl.gz"), state);
  check(!state.pendingHour, "hourly-review without matching batch");
  check(
    state.hourly.length === HOURS && state.completed >= 1,
    "need 6 hourly snapshots and completed event",
  );
  state.hourly.forEach((snapshot, index) =>
    check(snapshot.hour === index + 1, "hourly snapshots out of order"),
  );
  check(
    state.batches > 0 && state.lastTs - state.firstTs >= HOURS * MS_PER_HOUR,
    "batches must span >=6h",
  );
  compareTotals(state, report.shift);
  printReport(dir, run, report, state);
}
main().catch((error) => {
  console.error(`verify-night: ${error.message}`);
  process.exitCode = 1;
});
