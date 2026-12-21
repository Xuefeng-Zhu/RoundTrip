import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { corpus } from "./corpus.mjs";
import { baseline, convert } from "./converter.mjs";
import { inspect } from "./witness.mjs";

const BATCH_SIZE = 512;
const START_SEED = 1000;
const CHECKPOINT_FILE = "sweep.json";

function readCheckpoint(file) {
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
      state.losses > state.orders ||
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

export async function sweep({ dir, minutes, policy, log, hourlyReview } = {}) {
  if (typeof dir !== "string" || dir.length === 0)
    throw new Error("sweep: dir is required");
  const durationMs = Number(minutes) * 60_000;
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new Error("sweep: minutes must be a non-negative number");
  }

  mkdirSync(dir, { recursive: true });
  const checkpointPath = join(dir, CHECKPOINT_FILE);
  const saved = readCheckpoint(checkpointPath);
  const totals = saved
    ? {
        batches: saved.batches,
        orders: saved.orders,
        losses: saved.losses,
        remaining: saved.remaining,
      }
    : { batches: 0, orders: 0, losses: 0, remaining: 0 };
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
    const before = await inspect(csv, await baseline(csv));
    const after = await inspect(csv, await convert(csv, policy));
    const losses = idLosses(before, BATCH_SIZE);
    const remaining =
      after.findings.length +
      Number(
        after.orders !== BATCH_SIZE ||
          !after.amountsNumeric ||
          after.distinctIds !== BATCH_SIZE,
      );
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
      let review;
      try {
        review = await hourlyReview({
          phase: "hourly",
          hour,
          ...totals,
          lossesMeaning: "Baseline ID collisions",
          remainingMeaning: "Repaired discrepancies",
          sonar: "Pending",
        });
      } catch {
        review = "Reviewer unavailable";
      }
      log({
        type: "hourly-review",
        hour,
        ...totals,
        review: ["CONTINUE", "INVESTIGATE"].includes(review)
          ? review
          : "UNCONFIRMED",
      });
      lastHour = hour;
    }
    atomicWriteJson(checkpointPath, {
      lastHour,
      nextSeed: seed,
      ...totals,
      startedMs,
      elapsedMs: elapsed(),
    });

    if (typeof log === "function") {
      log({
        type: "batch",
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
    startedAt: new Date(startedMs).toISOString(),
    endedAt: new Date(endedMs).toISOString(),
    elapsedMs: elapsed(),
  };
}
