import {
  requestReviewWithBackup,
  reviewLabel,
  REVIEW_REASONS,
} from "./review.mjs";
import { checkGate } from "./gate.mjs";
import { createCrew, requestRepair } from "./agents.mjs";
import { auditAdapter, excelAdapter } from "./adapters/index.mjs";

const EXPECTED_POLICY = Object.freeze({
  order_id: "text",
  zip: "text",
  amount: "decimal",
  note: "text",
});

const SCHEMA_DESCRIPTION =
  "order_id: text, zip: text, amount: decimal, note: text";

function countFindingsByField(findings) {
  const counts = {};
  for (const finding of findings ?? []) {
    const field = finding?.field ?? "unknown";
    counts[field] = (counts[field] ?? 0) + 1;
  }
  return counts;
}

function buildScoutSummary(pipelines) {
  return {
    schema: SCHEMA_DESCRIPTION,
    pipelines: pipelines.map(({ label, before }) => ({
      label,
      counts: {
        orders: before.orders,
        distinctIds: before.distinctIds,
        amountsNumeric: before.amountsNumeric,
        findings: before.findings.length,
      },
      fields: countFindingsByField(before.findings),
    })),
  };
}

function aggregateSummary(pipelines, key) {
  const results = pipelines.map((pipeline) => pipeline[key]);
  return {
    schema: SCHEMA_DESCRIPTION,
    counts: {
      orders: results.reduce((sum, result) => sum + result.orders, 0),
      distinctIds: results.reduce((sum, result) => sum + result.distinctIds, 0),
      amountsNumeric: results.every((result) => result.amountsNumeric),
      findings: results.reduce(
        (sum, result) => sum + result.findings.length,
        0,
      ),
    },
  };
}

function countNumericTypeFailures(findings) {
  return (findings ?? []).filter(
    (finding) => finding.field === "amount" && finding.code === "TYPE_MISMATCH",
  ).length;
}

function assertPolicy(policy) {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    throw new Error("Rejected policy: expected a plain object");
  }
  const expectedKeys = Object.keys(EXPECTED_POLICY);
  const keys = Object.keys(policy);
  if (keys.length !== expectedKeys.length) {
    throw new Error("Rejected policy: unexpected fields");
  }
  for (const key of expectedKeys) {
    if (
      !Object.prototype.hasOwnProperty.call(policy, key) ||
      policy[key] !== EXPECTED_POLICY[key]
    ) {
      throw new Error(`Rejected policy: invalid mapping for ${key}`);
    }
  }
  return policy;
}

function offlineDiagnosis() {
  return {
    notes: [
      "Keep order_id, zip, and note as text to preserve leading zeros and formatting.",
      "Parse amount as decimal so numeric aggregation and witness checks can pass.",
    ],
  };
}

export function decideReview(summary, recommendation, failure) {
  const control = summary.allTextNegativeControl;
  const perAdapterMismatch = control.perAdapter?.some(
    (entry) => entry.observed !== entry.expected,
  );
  const broken =
    summary.repaired.counts.findings > 0 ||
    Boolean(summary.shift?.remaining) ||
    control.observedNumericTypeFailures !==
      control.expectedNumericTypeFailures ||
    perAdapterMismatch;
  const expected = broken
    ? "INVESTIGATE"
    : summary.sonar === "OK"
      ? "INSPECT_POLICY"
      : "CHECK_SONAR";
  const matched = recommendation === undefined || recommendation === expected;
  const notes = {
    INVESTIGATE:
      "Compare the repaired output with the source and inspect the all-text control before proceeding.",
    CHECK_SONAR:
      "Check the SonarQube analysis for this commit before approving the column mapping.",
    INSPECT_POLICY:
      "Review the proposed column types and all outputs before applying this change.",
  };
  const review = { notes: [notes[expected]] };
  if (!matched) {
    const mismatch = Object.hasOwn(notes, recommendation)
      ? REVIEW_REASONS.INCONSISTENCY
      : REVIEW_REASONS.INVALID_ACTION;
    review.reason = reviewLabel(failure) ? failure : mismatch;
    review.notes.push(
      reviewLabel(review.reason) + ". Manual investigation required.",
    );
  }
  return {
    review,
    reviewerAction: matched ? (recommendation ?? "OFFLINE") : "UNCONFIRMED",
    verdict:
      broken || !matched || ["UNVERIFIED", "ERROR"].includes(summary.sonar)
        ? "blocked"
        : "needs_review",
  };
}

export function finalSummary(pipelines, shift, sonar) {
  const perAdapter = pipelines.map((pipeline) => {
    const expected = pipeline.after.orders;
    const observed = countNumericTypeFailures(pipeline.control);
    return {
      id: pipeline.id,
      label: pipeline.label,
      expected,
      observed,
    };
  });
  return {
    phase: "final",
    baseline: aggregateSummary(pipelines, "before"),
    repaired: aggregateSummary(pipelines, "after"),
    allTextNegativeControl: {
      expectedNumericTypeFailures: perAdapter.reduce(
        (sum, entry) => sum + entry.expected,
        0,
      ),
      observedNumericTypeFailures: perAdapter.reduce(
        (sum, entry) => sum + entry.observed,
        0,
      ),
      perAdapter,
    },
    lossesMeaning: "IDs lost in baseline only",
    remainingMeaning: "Repaired discrepancies",
    sonar,
    shift,
  };
}

export async function runFinalReview(summary, ask, backup) {
  const { output, reason, attempt, trail } = await requestReviewWithBackup(
    ask,
    backup,
    summary,
  );
  // Only the explicitly offline path may omit a recommendation.
  const action = typeof output === "string" ? output.trim() : null;
  const decision = decideReview(summary, action, reason);
  if (attempt > 1) decision.review.attempts = attempt;
  Object.assign(decision.review, trail);
  return decision;
}

export function buildSteps({
  csv,
  live,
  save,
  project,
  revision,
  adapters = [excelAdapter],
  backup = null,
  crew = null,
}) {
  if (
    !adapters.length ||
    new Set(adapters.map((a) => a.id)).size !== adapters.length
  )
    throw new Error("Expected unique adapters");
  const multiple = adapters.length > 1;

  const getCrew = () => {
    if (!crew) crew = createCrew();
    return crew;
  };

  return [
    {
      name: "scan",
      run: async () => {
        const pipelines = [];
        for (const adapter of adapters) {
          const before = await auditAdapter(
            adapter,
            csv,
            "baseline",
            undefined,
            save,
            multiple,
          );
          pipelines.push({ id: adapter.id, label: adapter.label, before });
        }
        return { pipelines };
      },
    },
    {
      name: "scout",
      run: async (previous) => {
        const summary = buildScoutSummary(previous.pipelines);
        const diagnosis = live
          ? await getCrew().diagnose(summary)
          : offlineDiagnosis();
        return { ...previous, diagnosis };
      },
    },
    {
      name: "repair",
      run: async (previous) => {
        const proposed = live
          ? await (crew?.repair ?? requestRepair)({
              schema:
                "Order numbers and postal codes must retain all digits, notes must not be coerced, monetary amounts must support SUM",
              diagnosis: previous.diagnosis,
              adapterNames: adapters.map(
                (adapter) => adapter.label ?? adapter.id,
              ),
            })
          : { ...EXPECTED_POLICY };
        const policy = assertPolicy(proposed);
        save("proposed-policy.json", `${JSON.stringify(policy, null, 2)}\n`);
        return { ...previous, policy };
      },
    },
    {
      name: "verify",
      run: async (previous) => {
        const pipelines = [];
        for (let index = 0; index < adapters.length; index++) {
          const adapter = adapters[index];
          const prior = previous.pipelines[index];
          const controlInspection = await auditAdapter(
            adapter,
            csv,
            "control",
            undefined,
            save,
            multiple,
          );
          const after = await auditAdapter(
            adapter,
            csv,
            "repair",
            previous.policy,
            save,
            multiple,
          );
          pipelines.push({
            id: prior.id,
            label: prior.label,
            before: prior.before,
            control: controlInspection.findings,
            after,
          });
        }
        return { ...previous, pipelines };
      },
    },
    {
      name: "review",
      run: async (previous) => {
        const gate = await checkGate(project, revision);
        const pipelines = previous.pipelines;
        const summary = finalSummary(pipelines, previous.shift, gate.status);
        const decision = live
          ? await runFinalReview(
              summary,
              (input) => getCrew().review(input),
              backup,
            )
          : decideReview(summary);
        const result = {
          ...decision,
          ...(live && crew?.runtime ? { runtime: crew.runtime } : {}),
          shift: previous.shift,
          pipelines,
          policy: previous.policy,
          diagnosis: previous.diagnosis,
          gate,
        };
        if (pipelines.length === 1) {
          const [pipeline] = pipelines;
          return {
            ...result,
            before: pipeline.before,
            after: pipeline.after,
            findings: pipeline.before?.findings,
            remaining: pipeline.after?.findings,
            control: pipeline.control,
          };
        }
        return result;
      },
    },
  ];
}
