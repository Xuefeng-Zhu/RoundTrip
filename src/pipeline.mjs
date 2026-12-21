import { checkGate } from "./gate.mjs";
import { baseline, allText, convert } from "./converter.mjs";
import { inspect } from "./witness.mjs";
import { createCrew, requestRepair } from "./agents.mjs";

const EXPECTED_POLICY = Object.freeze({
  order_id: "text",
  zip: "text",
  amount: "decimal",
  note: "text",
});

const SCHEMA_DESCRIPTION =
  "order_id: text, zip: text, amount: decimal, note: text";

function buildSummary(result) {
  return {
    schema: SCHEMA_DESCRIPTION,
    counts: {
      orders: result.orders,
      distinctIds: result.distinctIds,
      amountsNumeric: result.amountsNumeric,
      findings: result.findings.length,
    },
  };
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

export function decideReview(summary, recommendation) {
  const control = summary.allTextNegativeControl;
  const broken =
    summary.repaired.counts.findings > 0 ||
    Boolean(summary.shift?.remaining) ||
    control.observedNumericTypeFailures !== control.expectedNumericTypeFailures;
  const expected = broken
    ? "INVESTIGATE"
    : summary.sonar === "OK"
      ? "INSPECT_POLICY"
      : "CHECK_SONAR";
  const matched = recommendation === undefined || recommendation === expected;
  const notes = {
    INVESTIGATE:
      "Compare the repaired workbook with the source and inspect the all-text control before proceeding.",
    CHECK_SONAR:
      "Check the SonarQube analysis for this commit before approving the column mapping.",
    INSPECT_POLICY:
      "Review the proposed column types and both workbooks before applying this change.",
  };
  const review = { notes: [notes[expected]] };
  if (!matched)
    review.notes.push(
      "Reviewer unavailable or inconsistent with measured results. Manual investigation required.",
    );
  return {
    review,
    reviewerAction: matched ? (recommendation ?? "OFFLINE") : "UNCONFIRMED",
    verdict:
      broken || !matched || ["UNVERIFIED", "ERROR"].includes(summary.sonar)
        ? "blocked"
        : "needs_review",
  };
}

export function buildSteps({ csv, live, save, project, revision }) {
  let crew = null;

  const getCrew = () => {
    if (!crew) crew = createCrew();
    return crew;
  };

  return [
    {
      name: "scan",
      run: async () => {
        const baselineBuffer = await baseline(csv);
        save("baseline.xlsx", baselineBuffer);
        const before = await inspect(csv, baselineBuffer);
        return { before };
      },
    },
    {
      name: "scout",
      run: async (previous) => {
        const summary = buildSummary(previous.before);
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
          ? await requestRepair({
              schema:
                "Order numbers and postal codes must retain all digits, notes must not be coerced, monetary amounts must support SUM",
              diagnosis: previous.diagnosis,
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
        const allTextBuffer = await allText(csv);
        save("all-text.xlsx", allTextBuffer);
        const allTextInspection = await inspect(csv, allTextBuffer);
        const repairedBuffer = await convert(csv, previous.policy);
        save("repaired.xlsx", repairedBuffer);
        const after = await inspect(csv, repairedBuffer);
        return { ...previous, allTextInspection, after };
      },
    },
    {
      name: "review",
      run: async (previous) => {
        const gate = await checkGate(project, revision);
        const summary = {
          phase: "final",
          baseline: buildSummary(previous.before),
          repaired: buildSummary(previous.after),
          allTextNegativeControl: {
            expectedNumericTypeFailures: previous.before.orders,
            observedNumericTypeFailures:
              previous.allTextInspection.findings.filter(
                (f) => f.field === "amount" && f.code === "TYPE_MISMATCH",
              ).length,
          },
          lossesMeaning: "IDs lost in baseline only",
          remainingMeaning: "Repaired discrepancies",
          sonar: gate.status,
          shift: previous.shift,
        };
        let recommendation;
        if (live) {
          try {
            recommendation = await getCrew().review(summary);
          } catch {
            recommendation = null;
          }
        }
        return {
          ...decideReview(summary, recommendation),
          shift: previous.shift,
          before: previous.before,
          after: previous.after,
          findings: previous.before?.findings,
          remaining: previous.after?.findings,
          control: previous.allTextInspection?.findings,
          policy: previous.policy,
          diagnosis: previous.diagnosis,
          gate,
        };
      },
    },
  ];
}
