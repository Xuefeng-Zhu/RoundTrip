import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createGunzip } from "node:zlib";

const ADAPTERS = ["exceljs", "json", "pandas"];
const COUNT_KEYS = ["baselineFindings", "losses", "remaining"];
const TOTAL_KEYS = ["batches", "orders", "losses", "remaining"];
const BATCH_SIZE = 512,
  SAMPLE_SIZE = 12,
  START_SEED = 1000,
  HOURS = 6,
  MS_PER_HOUR = 3600000;
const ACTIONS = Object.freeze({
  CONTINUE: "CONTINUE",
  INVESTIGATE: "INVESTIGATE",
  UNCONFIRMED: "UNCONFIRMED",
});
const REVIEWS = new Set(Object.values(ACTIONS));
const EXPECTED_EVENTS = Object.freeze(
  [
    ["started", "scan"],
    ["step-start", "scan"],
    ["step-end", "scan"],
    ["step-start", "scout"],
    ["step-end", "scout"],
    ["step-start", "repair"],
    ["step-end", "repair"],
    ["step-start", "verify"],
    ["step-end", "verify"],
    ["step-start", "sweep"],
    ["step-end", "sweep"],
    ["step-start", "review"],
    ["step-end", "review"],
    ["completed", "review"],
  ].map(([type, step]) => Object.freeze({ type, step })),
);
const SWEEP_CURSOR = EXPECTED_EVENTS.findIndex(
  (item) => item.type === "step-end" && item.step === "sweep",
);
const FORBIDDEN_EVENT_TYPES = new Set([
  "paused",
  "pause",
  "step-error",
  "failed",
  "error",
]);
const NO_REASON = "none";
const ORIGINAL_DECISION = Object.freeze({
  verdict: "needs_review",
  reviewerAction: "INSPECT_POLICY",
});
const BUNDLES = [
  {
    dir: "night-79fda4e",
    label: "79fda4e",
    hourlyActions: Array(HOURS).fill(ACTIONS.UNCONFIRMED),
    hasHourlyReport: false,
    ...ORIGINAL_DECISION,
    digests: {
      "run.json":
        "625e1aa0b5d6396aa1b5d7b9116fc830b18facc554535a6bc7f941d4dff5f731",
      "report.json":
        "c6200f5a995b29b2b6d3710ee67bfa39d74c295e056e8d646bc1882dfdaa17b8",
      "events.jsonl.gz":
        "d3b829a85131190700f30e694c7458ec49ecc89e209dc733b2cb3b012403c68a",
    },
  },
  {
    dir: "night-9f4edb5",
    label: "9f4edb5",
    hourlyActions: Array(HOURS).fill(ACTIONS.CONTINUE),
    hasHourlyReport: true,
    ...ORIGINAL_DECISION,
    runId: "run-mxyffiu4-dd5a906e",
    revision: "9f4edb5dd3ebde3a9914fc3be85e0d8e1e257f85",
    analysisId: "8c7d12db-66b1-4ffd-8331-f1fab14287ec",
    digests: {
      "run.json":
        "6ff5f4c0f905d7a78b9a5b6e639708655f83dcdae338e1a4d2d22e3a050de5e9",
      "report.json":
        "93f2bbf529f6ea995de27c8ba3a412ac30126b2e5e4883ca6365007ec32f9743",
      "events.jsonl.gz":
        "73594a927c4caefcab5911b51042ee71c5a5ef324a5665a4d6c477c0867e789e",
    },
  },
  {
    dir: "night-1d40d65",
    label: "1d40d65",
    hourlyActions: [
      ACTIONS.CONTINUE,
      ACTIONS.UNCONFIRMED,
      ACTIONS.CONTINUE,
      ACTIONS.CONTINUE,
      ACTIONS.UNCONFIRMED,
      ACTIONS.UNCONFIRMED,
    ],
    hourlyReasons: [
      NO_REASON,
      "inconsistency",
      NO_REASON,
      NO_REASON,
      "unavailable",
      "unavailable",
    ],
    hasHourlyReport: true,
    verdict: "blocked",
    reviewerAction: ACTIONS.UNCONFIRMED,
    runId: "run-mxz3acjg-c835906f",
    revision: "1d40d65f627120b076abdda2c01d087afe3f5ee4",
    analysisId: "dba4deab-1f80-426f-b2a8-fc34f7e56573",
    digests: {
      "run.json":
        "f33470a3cd8912b86fb698622d28edd11e49550cf1a93812c2ea68dcb88d7af6",
      "report.json":
        "61404310bd6555f7f214a9f20403258f58c9a2a38f8d2abe7a24c2ab5acd61f0",
      "events.jsonl.gz":
        "f5bec7b3c080ec1a85949ebf29e3135ebb13bbf97a6ba4249f055ca3814e7b17",
    },
  },
];
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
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

function reviewAction(value, label) {
  const action = value?.review ?? value?.action;
  check(REVIEWS.has(action), `${label}: invalid review action`);
  if (value?.review !== undefined && value?.action !== undefined)
    check(value.review === value.action, `${label}: review action mismatch`);
  return action;
}

function validateConfig(run, report) {
  check(
    run?.config?.live === true &&
      run.config.adapter === "all" &&
      run.config.command === "shift",
    "expected a live all-adapter shift",
  );
  check(
    run.config.project === report.gate?.project &&
      run.config.project === "Xuefeng-Zhu_RoundTrip",
    "Sonar project mismatch",
  );
}

export function validateRunIdentity(bundle, run, report) {
  check(
    typeof run?.runId === "string" && run.runId && report?.runId === run.runId,
    "runId mismatch",
  );
  if (bundle.runId)
    check(
      run.runId === bundle.runId && report.runId === bundle.runId,
      `${bundle.label}: runId mismatch`,
    );
  if (!bundle.runtime) return;
  check(
    isDeepStrictEqual(run.config?.runtime, bundle.runtime) &&
      isDeepStrictEqual(report.runtime, bundle.runtime),
    "run/report runtime mismatch",
  );
  check(run.config.minutes === 370, "expected 370 minutes");
  check(
    isCount(report.shift?.elapsedMs) && report.shift.elapsedMs >= 22_200_000,
    "shift elapsedMs too short",
  );
  check(
    run.inputDigest === bundle.digests["original.csv"],
    "inputDigest mismatch",
  );
}

function validateRevision(bundle, run, report) {
  const rev = run?.config?.revision;
  check(
    isSha(rev) && report.revision === rev && report.gate?.revision === rev,
    "revision mismatch",
  );
  if (bundle.revision)
    check(
      bundle.revision.startsWith(bundle.label) &&
        rev === bundle.revision &&
        report.revision === bundle.revision &&
        report.gate?.revision === bundle.revision,
      `${bundle.label}: revision mismatch`,
    );
}

function validateGate(bundle, report) {
  check(
    report.gate?.status === "OK" && report.gate.analysisId?.length > 0,
    "gate OK/analysisId required",
  );
  if (bundle.analysisId)
    check(
      report.gate?.analysisId === bundle.analysisId,
      `${bundle.label}: analysisId mismatch`,
    );
}

function validatePipelines(pipelines) {
  check(
    Array.isArray(pipelines) && hasAdapters(pipelines.map((p) => p?.id)),
    "pipeline adapters invalid",
  );
  validateControls(pipelines);
  validateSamples(pipelines);
}

function validateStatic(bundle, run, report) {
  validateConfig(run, report);
  validateRunIdentity(bundle, run, report);
  check(
    report?.status === "complete" && report.mode === "live",
    "report must be live and complete",
  );
  validateRevision(bundle, run, report);
  validateGate(bundle, report);
  validatePipelines(report.pipelines);
  validateShift(report.shift);
  check(
    report.verdict === bundle.verdict &&
      report.reviewerAction === bundle.reviewerAction,
    `${bundle.label}: original verdict/reviewer action required`,
  );
}

function validateControls(pipelines) {
  for (const p of pipelines) {
    const label = `pipeline ${p?.id}`;
    const control = p?.control;
    check(
      Array.isArray(control) && control.length === SAMPLE_SIZE,
      `${label}: control length invalid`,
    );
    control.forEach((item, index) => {
      const row = index + 2;
      check(
        item?.code === "TYPE_MISMATCH" &&
          item?.field === "amount" &&
          item?.row === row,
        `${label}: control ${index + 1} must be amount TYPE_MISMATCH row ${row}`,
      );
    });
  }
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
  cursor: 0,
  firstTs: null,
  lastTs: null,
  lastEventTs: null,
});

function acceptHourlyEvent(state, event) {
  check(
    event.hour === state.hourly.length + 1 && event.hour <= HOURS,
    "bad hourly review hour",
  );
  requireCounts(event, TOTAL_KEYS, `hourly-review hour ${event.hour}`);
  const review = reviewAction(event, "hourly-review");
  check(
    event.reason === undefined || typeof event.reason === "string",
    "hourly-review reason invalid",
  );
  state.pendingHour = {
    ts: event.ts,
    hour: event.hour,
    batches: event.batches,
    orders: event.orders,
    losses: event.losses,
    remaining: event.remaining,
    review,
    reason: event.reason,
  };
}

function applyBatch(state, event, ts) {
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
  state.lastTs = ts;
  state.firstTs ??= ts;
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

function isForbiddenEvent(event) {
  const type = typeof event?.type === "string" ? event.type : "";
  return FORBIDDEN_EVENT_TYPES.has(type) || /pause|error|fail/i.test(type);
}

function advanceEvent(state, event) {
  const expected = EXPECTED_EVENTS[state.cursor];
  check(
    expected !== undefined &&
      event.type === expected.type &&
      event.step === expected.step,
    "unexpected event sequence",
  );
  state.cursor += 1;
}

function processSweepEvent(state, event, ts) {
  check(state.cursor === SWEEP_CURSOR, "batch/hourly-review only within sweep");
  if (event.type === "batch") applyBatch(state, event, ts);
  else acceptHourlyEvent(state, event);
}

export function processEvent(event, state) {
  if (state.runtime) {
    check(event?.runId === state.runId, "event runId mismatch");
    check(isDeepStrictEqual(event.runtime, state.runtime), "event runtime mismatch");
  }
  if (event?.type === "checkpoint") return;
  check(
    event?.runId === state.runId && validTime(event.ts),
    "event runId/timestamp invalid",
  );
  const ts = Date.parse(event.ts);
  check(
    state.lastEventTs === null || ts >= state.lastEventTs,
    "event timestamps must be monotonic",
  );
  state.lastEventTs = ts;
  check(!state.completed, "unexpected event after completion");
  check(!isForbiddenEvent(event), "paused or failed event");
  if (state.pendingHour)
    check(event.type === "batch", "hourly-review must precede its batch");
  if (event.type === "batch" || event.type === "hourly-review") {
    processSweepEvent(state, event, ts);
    return;
  }
  advanceEvent(state, event);
  if (event.type === "completed") state.completed += 1;
}

async function scanEvents(stream, state) {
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

function checkReason(bundle, index, reason, label) {
  if (!bundle.hourlyReasons) return;
  const expected = bundle.hourlyReasons[index];
  const ok =
    expected === NO_REASON ? reason === undefined : reason === expected;
  check(ok, `${bundle.label}: ${label} hour ${index + 1} reason mismatch`);
}

function compareHourly(bundle, report, state) {
  check(state.hourly.length === HOURS, "need six hourly snapshots");
  check(
    bundle.hourlyActions.length === HOURS &&
      (!bundle.hourlyReasons || bundle.hourlyReasons.length === HOURS),
    `${bundle.label}: expected hourly actions/reasons invalid`,
  );
  state.hourly.forEach((snapshot, index) => {
    check(snapshot.hour === index + 1, "hourly snapshots out of order");
    check(
      snapshot.review === bundle.hourlyActions[index],
      `${bundle.label}: hourly review action mismatch`,
    );
    if (bundle.runtime && index > 0)
      check(
        Date.parse(snapshot.ts) > Date.parse(state.hourly[index - 1].ts),
        "hourly reviews must be chronological",
      );
    if (bundle.runtime || snapshot.reason !== undefined)
      checkReason(bundle, index, snapshot.reason, "hourly-review");
  });
  if (!bundle.hasHourlyReport) return;
  const expected = report.hourlyReviews;
  check(
    Array.isArray(expected) && expected.length === HOURS,
    "hourlyReviews length invalid",
  );
  expected.forEach((item, index) => {
    const snapshot = state.hourly[index];
    check(
      item?.hour === index + 1 && item.hour === snapshot.hour,
      "hourlyReviews hour mismatch",
    );
    check(item?.ts === snapshot.ts, "hourlyReviews ts mismatch");
    for (const key of TOTAL_KEYS)
      check(item?.[key] === snapshot[key], `hourlyReviews.${key} mismatch`);
    const action = reviewAction(item, "hourlyReviews");
    check(action === snapshot.review, "hourlyReviews action mismatch");
    checkReason(bundle, index, item.reason, "hourlyReviews");
    if (snapshot.reason !== undefined)
      check(item.reason === snapshot.reason, "hourlyReviews reason mismatch");
  });
}

function validateFinalState(bundle, report, state) {
  check(!state.pendingHour, "hourly-review without matching batch");
  check(state.cursor === EXPECTED_EVENTS.length, "incomplete event sequence");
  check(state.completed === 1, "need exactly one completed event");
  check(
    state.batches > 0 && state.lastTs - state.firstTs >= HOURS * MS_PER_HOUR,
    "batches must span >=6h",
  );
  compareHourly(bundle, report, state);
  compareTotals(state, report.shift);
}

function reviewText(value) {
  if (value === "INSPECT_POLICY") return "INSPECT_POLICY";
  if (value === "CHECK_SONAR") return "CHECK_SONAR";
  check(REVIEWS.has(value), "invalid review action");
  return value;
}

function printReport(bundle, report, state) {
  for (const key of TOTAL_KEYS)
    check(isCount(state[key]), `state.${key} must be a non-negative integer`);
  check(isCount(state.batches), "state.batches must be a non-negative integer");
  for (const id of ADAPTERS)
    requireCounts(state.perAdapter[id], COUNT_KEYS, `state.perAdapter.${id}`);
  const uncertain =
    report.reviewerAction === ACTIONS.UNCONFIRMED ||
    state.hourly.some((h) => h.review === ACTIONS.UNCONFIRMED);
  const per = ADAPTERS.map(
    (id) =>
      `${id} ${COUNT_KEYS.map((k) => `${k}=${state.perAdapter[id][k]}`).join(" ")}`,
  ).join("; ");
  const hours = state.hourly
    .map((h, index) => {
      check(h.hour === index + 1, "hourly snapshot hour invalid");
      return `hour ${index + 1}=${reviewText(h.review)}`;
    })
    .join("; ");
  console.log(`Archive: ${bundle.label}`);
  console.log(
    `Batches=${state.batches} orders=${state.orders} losses=${state.losses} remaining=${state.remaining}`,
  );
  console.log(
    `Sweep span in seconds: ${Math.floor((state.lastTs - state.firstTs) / 1000)}`,
  );
  console.log(`Per-adapter: ${per}`);
  console.log(`Hourly reviews: ${hours}`);
  console.log(`Reviewer action: ${reviewText(report.reviewerAction)}`);
  const result = uncertain
    ? "Batch totals match. Unconfirmed checks require human review."
    : "local consistency checks passed";
  console.log(`Result: ${result}`);
  console.log(
    "This checks local consistency only. Review the original artifacts before adoption.",
  );
}

const CORE_FILES = ["run.json", "report.json", "events.jsonl.gz"];
export const FOLLOW_FILES = Object.freeze([
  ...CORE_FILES,
  "original.csv",
  "proposed-policy.json",
  "original.html",
]);

function verifyDigests(read, { digests, runtime }) {
  for (const name of runtime ? FOLLOW_FILES : CORE_FILES)
    check(
      typeof digests?.[name] === "string" &&
        createHash("sha256")
          .update(read(name))
          .digest("hex") === digests[name],
      `archive digest mismatch: ${name}`,
    );
}

export async function verifyBundle(bundle, assets) {
  check(
    /^[0-9a-f]{7}$/.test(bundle.label) &&
      bundle.dir === `night-${bundle.label}`,
    "archive label must be its short commit SHA",
  );
  const dir = join(import.meta.dirname, "..", "evidence", bundle.dir);
  const read = (name) => (assets ? assets[name] : readFileSync(join(dir, name)));
  verifyDigests(read, bundle);
  const run = JSON.parse(read("run.json")),
    report = JSON.parse(read("report.json"));
  validateStatic(bundle, run, report);
  const state = initialState(run.runId);
  state.runtime = bundle.runtime;
  const stream = assets
    ? Readable.from([assets["events.jsonl.gz"]])
    : createReadStream(join(dir, "events.jsonl.gz"));
  await scanEvents(stream, state);
  validateFinalState(bundle, report, state);
  printReport(bundle, report, state);
  return report;
}

async function main() {
  check(
    process.argv.length === 2,
    "usage: node examples/verify-night.mjs (no arguments)",
  );
  for (const bundle of BUNDLES) await verifyBundle(bundle);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error(
      "Verification failed. Check the bundled evidence and rerun without arguments.",
    );
    process.exitCode = 1;
  });
}
