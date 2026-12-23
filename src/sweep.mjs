import {
  requestReviewWithBackup,
  REVIEW_REASONS as HOURLY_REASONS,
} from "./review.mjs";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { corpus } from "./corpus.mjs";
import { auditAdapter, excelAdapter } from "./adapters/index.mjs";

const BATCH_SIZE = 512;
const START_SEED = 1000;
const CHECKPOINT_FILE = "sweep.json";

function totalsMatch(state, adapters) {
  const items = adapters.map((a) => state.perAdapter?.[a.id]);
  if (
    !items.every(
      (item) =>
        item &&
        ["losses", "remaining", "baselineFindings"].every(
          (k) => Number.isSafeInteger(item[k]) && item[k] >= 0,
        ) &&
        item.losses <= state.orders,
    )
  )
    return false;
  return ["losses", "remaining"].every(
    (k) => items.reduce((n, v) => n + v[k], 0) === state[k],
  );
}

function readCheckpoint(file, adapters) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    if (
      ![
        "batches",
        "orders",
        "losses",
        "remaining",
        "elapsedMs",
        "nextSeed",
        "startedMs",
      ].every((key) => Number.isSafeInteger(state[key]) && state[key] >= 0) ||
      !totalsMatch(state, adapters) ||
      JSON.stringify(state.adapterIds) !==
        JSON.stringify(adapters.map((a) => a.id)) ||
      state.nextSeed !== START_SEED + state.batches ||
      state.orders !== state.batches * BATCH_SIZE ||
      !Number.isSafeInteger(state.lastHour) ||
      state.lastHour < 0 ||
      state.lastHour > Math.floor(state.elapsedMs / 3600000)
    ) {
      throw new Error("Invalid sweep cursor");
    }
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function atomicWriteJson(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(value)}\n`, "utf8");
    renameSync(tmp, file);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {}
    throw error;
  }
}

function idLosses(result, orders) {
  const distinct = Number.isFinite(result?.distinctIds)
    ? result.distinctIds
    : 0;
  return Math.max(0, orders - distinct);
}

async function checkBatch(adapters, csv, policy) {
  const results = [];
  for (const adapter of adapters) {
    const before = await auditAdapter(adapter, csv, "baseline");
    const after = await auditAdapter(adapter, csv, "repair", policy);
    const remaining =
      after.findings.length ||
      Number(
        after.orders !== BATCH_SIZE ||
          !after.amountsNumeric ||
          after.distinctIds !== BATCH_SIZE,
      );
    results.push({
      id: adapter.id,
      baselineFindings: before.findings.length,
      losses: idLosses(before, BATCH_SIZE),
      remaining,
    });
  }
  return results;
}

const HOURLY_ACTIONS = new Set(["CONTINUE", "INVESTIGATE"]);
export { HOURLY_REASONS };

function validHourlyTotals(totals) {
  return (
    totals &&
    ["batches", "orders", "losses", "remaining"].every(
      (key) => Number.isSafeInteger(totals[key]) && totals[key] >= 0,
    )
  );
}

function hourlyInput(hour, totals) {
  return {
    phase: "hourly",
    hour,
    batches: totals.batches,
    orders: totals.orders,
    losses: totals.losses,
    remaining: totals.remaining,
    lossesMeaning:
      "Baseline ID losses summed across adapters; expected even when losses exceed orders",
    remainingMeaning:
      "Repaired discrepancies; only positive remaining means INVESTIGATE, otherwise CONTINUE",
  };
}

function judgeHourly({ output, reason }, expected) {
  if (reason) return { review: "UNCONFIRMED", reason };
  const action = typeof output === "string" ? output.trim() : "";
  if (!HOURLY_ACTIONS.has(action))
    return { review: "UNCONFIRMED", reason: HOURLY_REASONS.INVALID_ACTION };
  if (action !== expected)
    return { review: "UNCONFIRMED", reason: HOURLY_REASONS.INCONSISTENCY };
  return { review: action };
}

export async function runHourlyReview({
  hour,
  totals,
  hourlyReview,
  backupReview,
} = {}) {
  if (!Number.isSafeInteger(hour) || hour < 0 || !validHourlyTotals(totals))
    return { review: "UNCONFIRMED", reason: HOURLY_REASONS.INVALID_INPUT };
  if (typeof hourlyReview !== "function")
    return { review: "UNCONFIRMED", reason: HOURLY_REASONS.UNAVAILABLE };
  const result = await requestReviewWithBackup(
    hourlyReview,
    backupReview,
    hourlyInput(hour, totals),
  );
  const expected = totals.remaining > 0 ? "INVESTIGATE" : "CONTINUE";
  const retry = result.attempt > 1 ? { attempts: result.attempt } : {};
  return { ...judgeHourly(result, expected), ...retry, ...result.trail };
}

export async function sweep({
  adapters = [excelAdapter],
  dir,
  minutes,
  policy,
  log,
  hourlyReview,
  backupReview,
} = {}) {
  if (typeof dir !== "string" || dir.length === 0)
    throw new Error("sweep: dir is required");
  const durationMs = Number(minutes) * 60_000;
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new Error("sweep: minutes must be a non-negative number");
  }

  mkdirSync(dir, { recursive: true });
  const checkpointPath = join(dir, CHECKPOINT_FILE);
  const saved = readCheckpoint(checkpointPath, adapters);
  const totals = saved
    ? {
        batches: saved.batches,
        orders: saved.orders,
        losses: saved.losses,
        remaining: saved.remaining,
      }
    : { batches: 0, orders: 0, losses: 0, remaining: 0 };
  const perAdapter =
    saved?.perAdapter ??
    Object.fromEntries(
      adapters.map((a) => [
        a.id,
        { baselineFindings: 0, losses: 0, remaining: 0 },
      ]),
    );
  let seed = saved ? saved.nextSeed : START_SEED;

  const startedMs = saved?.startedMs ?? Date.now();
  const resumedMs = saved?.elapsedMs ?? 0;
  const sessionStart = performance.now();
  const elapsed = () =>
    Math.floor(resumedMs + performance.now() - sessionStart);

  let lastHour = saved?.lastHour ?? 0;
  while (!totals.remaining && elapsed() < durationMs) {
    const batchStartedMs = Date.now();
    const csv = corpus(seed, BATCH_SIZE);
    const checks = await checkBatch(adapters, csv, policy);
    let losses = 0,
      remaining = 0;
    for (const item of checks) {
      losses += item.losses;
      remaining += item.remaining;
      for (const key of ["baselineFindings", "losses", "remaining"])
        perAdapter[item.id][key] += item[key];
    }
    const regressed = remaining > 0;
    const elapsedMs = Math.max(0, Date.now() - batchStartedMs);

    totals.batches += 1;
    totals.orders += BATCH_SIZE;
    totals.losses += losses;
    totals.remaining += remaining;
    const completedSeed = seed;
    seed += 1;

    const hour = Math.floor(elapsed() / 3600000);
    if (hourlyReview && hour > lastHour) {
      const result = await runHourlyReview({
        hour,
        totals,
        hourlyReview,
        backupReview,
      });
      log({
        type: "hourly-review",
        hour,
        ...totals,
        ...result,
      });
      lastHour = hour;
    }
    atomicWriteJson(checkpointPath, {
      lastHour,
      adapterIds: adapters.map((a) => a.id),
      perAdapter,
      nextSeed: seed,
      ...totals,
      startedMs,
      elapsedMs: elapsed(),
    });

    if (typeof log === "function") {
      log({
        type: "batch",
        checks,
        seed: completedSeed,
        orders: BATCH_SIZE,
        elapsedMs,
        losses,
        remaining,
      });
    }

    if (regressed) break;
  }

  const endedMs = Date.now();
  return {
    ...totals,
    perAdapter,
    startedAt: new Date(startedMs).toISOString(),
    endedAt: new Date(endedMs).toISOString(),
    elapsedMs: elapsed(),
  };
}
