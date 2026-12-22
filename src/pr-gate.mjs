// Read-only pull-request quality gate backed by the public SonarCloud API.
// Runs identity -> poll -> decide inside the durable crew workflow, each attempt
// in a fresh private temp dir so a previous decision can never be reused.

import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runCrew } from "./workflow.mjs";

const PROJECT_KEY = "Xuefeng-Zhu_RoundTrip";
const SONAR_URL = `https://sonarcloud.io/api/project_pull_requests/list?project=${PROJECT_KEY}`;
const BASE_BRANCH = "main";
const MAX_CALLS = 18;
// Real automatic Sonar analyses can take several minutes; 20s x 17 retries is
// roughly six minutes queued, well inside the 10 minute job.
const RETRY_DELAY_MS = 20000;
const REQUEST_TIMEOUT_MS = 5000;
const NUMBER_RE = /^[1-9][0-9]{0,14}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const TERMINAL_KINDS = new Set(["OK", "ERROR", "MISMATCH", "MALFORMED"]);

const CLI_LABELS = {
  OK: "STATUS: OK\nACTION: REQUEST_HUMAN_REVIEW",
  ERROR: "STATUS: ERROR\nACTION: BLOCKED",
  UNAVAILABLE: "STATUS: UNAVAILABLE\nACTION: BLOCKED",
  MALFORMED: "STATUS: MALFORMED\nACTION: BLOCKED",
  MISMATCH: "STATUS: MISMATCH\nACTION: BLOCKED",
  INVALID: "STATUS: INVALID\nACTION: BLOCKED",
};

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeNumber(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) return undefined;
    return String(value);
  }
  if (typeof value === "string" && NUMBER_RE.test(value)) return value;
  return undefined;
}

function normalizeRevision(value) {
  if (typeof value !== "string" || !SHA_RE.test(value)) return undefined;
  return value;
}

function normalizeAttempts(value) {
  if (value === undefined) return MAX_CALLS;
  if (!Number.isInteger(value) || value < 1) return undefined;
  return Math.min(value, MAX_CALLS);
}

function findMatch(list, number) {
  const seen = new Set();
  let match = null;
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return "MALFORMED";
    }
    if (typeof item.key !== "string" || !NUMBER_RE.test(item.key)) {
      return "MALFORMED";
    }
    if (seen.has(item.key)) return "MALFORMED";
    seen.add(item.key);
    if (item.key === number) match = item;
  }
  return match;
}

function classifyCommit(commit, revision) {
  if (commit === undefined || commit === null) return "PENDING";
  if (typeof commit !== "object" || Array.isArray(commit)) return "MALFORMED";
  const sha = commit.sha;
  if (sha === undefined || sha === null) return "PENDING";
  if (typeof sha !== "string" || !SHA_RE.test(sha)) return "MALFORMED";
  return sha === revision ? undefined : "PENDING";
}

function classifyStatus(status) {
  if (status === undefined || status === null) return "PENDING";
  if (typeof status !== "object" || Array.isArray(status)) {
    return "MALFORMED";
  }
  const gate = status.qualityGateStatus;
  if (gate === "OK" || gate === "ERROR") return gate;
  if (gate === undefined || gate === null) return "PENDING";
  if (typeof gate === "string") return "PENDING";
  return "MALFORMED";
}

function classifyMatch(match, revision) {
  if (match.base !== BASE_BRANCH) return "MISMATCH";
  if (match.target !== undefined && match.target !== BASE_BRANCH) {
    return "MISMATCH";
  }
  const commitResult = classifyCommit(match.commit, revision);
  if (commitResult !== undefined) return commitResult;
  return classifyStatus(match.status);
}

function classify(payload, number, revision) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "MALFORMED";
  }
  const list = payload.pullRequests;
  if (!Array.isArray(list)) return "MALFORMED";
  const match = findMatch(list, number);
  if (match === "MALFORMED") return "MALFORMED";
  if (!match) return "PENDING";
  return classifyMatch(match, revision);
}

async function pollOnce(request, number, revision) {
  let response;
  try {
    response = await request(SONAR_URL, {
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return "UNAVAILABLE";
  }
  if (!response || response.ok !== true) return "UNAVAILABLE";

  let payload;
  try {
    payload = await response.json();
  } catch {
    return "MALFORMED";
  }
  return classify(payload, number, revision);
}

async function pollSonar({ request, sleep, maxCalls, number, revision }) {
  for (let call = 0; call < maxCalls; call += 1) {
    if (call > 0) await sleep(RETRY_DELAY_MS);
    const kind = await pollOnce(request, number, revision);
    if (TERMINAL_KINDS.has(kind)) return { kind, number, revision };
  }
  return { kind: "UNAVAILABLE", number, revision };
}

function decide(poll) {
  const value = poll && typeof poll === "object" ? poll : {};
  const identity =
    typeof value.number === "string" && typeof value.revision === "string"
      ? { number: value.number, revision: value.revision }
      : {};
  if (value.kind === "OK") {
    return { decision: "needs_review", status: "OK", ...identity };
  }
  if (value.kind === "ERROR") {
    return { decision: "blocked", status: "ERROR", ...identity };
  }
  if (value.kind === "MISMATCH") {
    return { decision: "blocked", status: "MISMATCH", ...identity };
  }
  if (value.kind === "MALFORMED") {
    return { decision: "blocked", status: "MALFORMED", ...identity };
  }
  return { decision: "blocked", status: "UNAVAILABLE", ...identity };
}

/**
 * Read-only PR gate: validates the CI identity, polls the public SonarCloud
 * pull-request list until the exact revision has an exact OK/ERROR quality
 * gate, and returns a fail-closed decision. Never writes to a repo or merges.
 */
export async function reviewPullRequest({
  number,
  revision,
  request = fetch,
  sleep = defaultSleep,
  attempts = MAX_CALLS,
} = {}) {
  const prNumber = normalizeNumber(number);
  const prRevision = normalizeRevision(revision);
  const maxCalls = normalizeAttempts(attempts);
  if (
    prNumber === undefined ||
    prRevision === undefined ||
    maxCalls === undefined ||
    typeof request !== "function" ||
    typeof sleep !== "function"
  ) {
    return { decision: "invalid", status: "INVALID" };
  }

  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), "roundtrip-pr-gate-"));
    const runId = `pr-gate-${randomUUID()}`;
    const result = await runCrew({
      dir,
      runId,
      steps: [
        {
          name: "identity",
          run: async (previous) => {
            if (
              !previous ||
              typeof previous !== "object" ||
              previous.runId !== runId
            ) {
              throw new Error("pr-gate: invalid identity handoff");
            }
            return { number: prNumber, revision: prRevision };
          },
        },
        {
          name: "poll_sonar",
          run: async (previous) => {
            if (
              !previous ||
              typeof previous !== "object" ||
              typeof previous.number !== "string" ||
              typeof previous.revision !== "string"
            ) {
              return { kind: "MALFORMED" };
            }
            return pollSonar({
              request,
              sleep,
              maxCalls,
              number: previous.number,
              revision: previous.revision,
            });
          },
        },
        {
          name: "decide",
          run: async (previous) => decide(previous),
        },
      ],
    });
    return result;
  } catch {
    return { decision: "blocked", status: "UNAVAILABLE" };
  } finally {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function main() {
  let status = "UNAVAILABLE";
  let ok = false;
  try {
    const result = await reviewPullRequest({
      number: process.env.PR_NUMBER,
      revision: process.env.PR_HEAD_SHA,
    });
    if (result?.decision === "needs_review" && result?.status === "OK") {
      status = "OK";
      ok = true;
    } else if (
      result &&
      Object.hasOwn(CLI_LABELS, result.status) &&
      result.status !== "OK"
    ) {
      status = result.status;
    }
  } catch {
    status = "UNAVAILABLE";
  }
  process.stdout.write(`${CLI_LABELS[status]}\n`);
  process.exitCode = ok ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
