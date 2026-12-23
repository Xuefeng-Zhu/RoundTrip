import { setTimeout as sleep } from "node:timers/promises";

export const REVIEW_REASONS = Object.freeze({
  UNAVAILABLE: "unavailable",
  INVALID_ACTION: "invalid-action",
  INCONSISTENCY: "inconsistency",
  INVALID_INPUT: "invalid-input",
  PAYMENT: "payment-required",
  AUTH: "access-denied",
  THROTTLED: "rate-limited",
  TIMEOUT: "timeout",
  PROVIDER: "provider-error",
  NETWORK: "network-error",
  EMPTY: "empty-response",
  CONFIG: "missing-key",
});

const labels = new Map([
  ["payment-required", "HTTP 402 · Check the Nexus plan or credits"],
  ["access-denied", "Check Nexus credentials and access"],
  ["rate-limited", "Nexus rate limit reached"],
  ["provider-error", "Nexus service error"],
  ["timeout", "Reviewer timed out"],
  ["network-error", "Reviewer connection failed"],
  ["empty-response", "Reviewer returned no content"],
  ["missing-key", "Fireworks key missing"],
  ["unavailable", "Reviewer unavailable"],
  ["inconsistency", "Recommendation conflicts with measurements"],
  ["invalid-action", "Unexpected reviewer response"],
  ["invalid-input", "Invalid review input"],
]);

export const reviewLabel = (reason) => labels.get(reason);

const retryable = new Set([
  "rate-limited",
  "timeout",
  "network-error",
  "provider-error",
]);
const networkCodes = new Set([
  "ECONNRESET",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
  "ETIMEDOUT",
]);

// Omega includes response bodies in error.message. Never persist or parse them.
function classify(error) {
  const status = error?.status;
  if (status === 402) return REVIEW_REASONS.PAYMENT;
  if (status === 401 || status === 403) return REVIEW_REASONS.AUTH;
  if (status === 429) return REVIEW_REASONS.THROTTLED;
  if (status === 408 || error?.name === "TimeoutError")
    return REVIEW_REASONS.TIMEOUT;
  if ([500, 502, 503, 504].includes(status)) return REVIEW_REASONS.PROVIDER;
  if (error?.code === "EMPTY_RESPONSE") return REVIEW_REASONS.EMPTY;
  if (error?.code === "MISSING_KEY") return REVIEW_REASONS.CONFIG;
  if (networkCodes.has(error?.cause?.code ?? error?.code))
    return REVIEW_REASONS.NETWORK;
  return REVIEW_REASONS.UNAVAILABLE;
}

// Retry one transient failure. Never repeat an answer to solicit a different vote.
export async function requestReview(ask, summary, wait = sleep) {
  for (let attempt = 1; ; attempt++) {
    try {
      const output = await ask(summary);
      return { output, attempt };
    } catch (error) {
      const reason = classify(error);
      const delay = Number.isFinite(error?.retryAfterMs)
        ? Math.max(1000, error.retryAfterMs)
        : 1000;
      if (attempt >= 2 || !retryable.has(reason) || delay > 10000)
        return { reason, attempt };
      await wait(delay);
    }
  }
}
