import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reviewPullRequest } from "../src/pr-gate.mjs";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const SONAR_URL =
  "https://sonarcloud.io/api/project_pull_requests/list?project=Xuefeng-Zhu_RoundTrip";

const jsonResponse = (body) => ({
  ok: true,
  status: 200,
  json: async () => body,
});

const prEntry = (overrides = {}) => ({
  key: "3",
  base: "main",
  target: "main",
  branch: "feat/gate",
  status: {
    qualityGateStatus: "OK",
    bugs: 0,
    vulnerabilities: 0,
    codeSmells: 0,
  },
  commit: { sha: SHA },
  ...overrides,
});

const payload = (pullRequests) => ({ pullRequests });

test("fresh exact OK returns needs_review with read-only request options", async () => {
  const seen = [];
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async (url, options) => {
      seen.push({ url, options });
      return jsonResponse(payload([prEntry()]));
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  assert.deepEqual(result, {
    decision: "needs_review",
    status: "OK",
    number: "3",
    revision: SHA,
  });
  assert.equal(seen.length, 1);
  assert.deepEqual(sleeps, []);
  assert.equal(seen[0].url, SONAR_URL);
  assert.equal(seen[0].options.method, "GET");
  assert.equal(seen[0].options.redirect, "manual");
  assert.equal(seen[0].options.credentials, "omit");
  assert.ok(seen[0].options.signal instanceof AbortSignal);
});

test("accepts a positive integer PR number and canonicalizes it", async () => {
  const result = await reviewPullRequest({
    number: 3,
    revision: SHA,
    request: async () => jsonResponse(payload([prEntry()])),
    sleep: async () => {},
  });
  assert.deepEqual(result, {
    decision: "needs_review",
    status: "OK",
    number: "3",
    revision: SHA,
  });
});

test("exact ERROR blocks without retry", async () => {
  let calls = 0;
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => {
      calls += 1;
      return jsonResponse(
        payload([
          prEntry({
            status: {
              qualityGateStatus: "ERROR",
              bugs: 0,
              vulnerabilities: 0,
              codeSmells: 0,
            },
          }),
        ]),
      );
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  assert.deepEqual(result, {
    decision: "blocked",
    status: "ERROR",
    number: "3",
    revision: SHA,
  });
  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);
});

test("wrong base blocks without retry", async () => {
  let calls = 0;
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => {
      calls += 1;
      return jsonResponse(payload([prEntry({ base: "develop" })]));
    },
    sleep: async () => {},
  });
  assert.equal(result.decision, "blocked");
  assert.equal(result.status, "MISMATCH");
  assert.equal(calls, 1);
});

test("wrong target blocks without retry", async () => {
  let calls = 0;
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => {
      calls += 1;
      return jsonResponse(payload([prEntry({ target: "develop" })]));
    },
    sleep: async () => {},
  });
  assert.equal(result.decision, "blocked");
  assert.equal(result.status, "MISMATCH");
  assert.equal(calls, 1);
});

test("missing target is accepted when base and gate match", async () => {
  const entry = prEntry();
  delete entry.target;
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    request: async () => jsonResponse(payload([entry])),
    sleep: async () => {},
  });
  assert.equal(result.decision, "needs_review");
  assert.equal(result.status, "OK");
});

test("missing status then OK retries and passes", async () => {
  const responses = [
    payload([prEntry({ status: null })]),
    payload([prEntry()]),
  ];
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => jsonResponse(responses.shift()),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "needs_review");
  assert.equal(result.status, "OK");
  assert.deepEqual(sleeps, [20000]);
});

test("missing commit then OK retries and passes", async () => {
  const responses = [
    payload([prEntry({ commit: null })]),
    payload([prEntry()]),
  ];
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => jsonResponse(responses.shift()),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "needs_review");
  assert.equal(result.status, "OK");
  assert.deepEqual(sleeps, [20000]);
});

test("missing status or commit never passes and fails closed", async () => {
  for (const body of [
    payload([prEntry({ status: null })]),
    payload([prEntry({ commit: null })]),
    payload([prEntry({ status: {} })]),
    payload([prEntry({ commit: {} })]),
  ]) {
    let calls = 0;
    const sleeps = [];
    const result = await reviewPullRequest({
      number: "3",
      revision: SHA,
      attempts: 2,
      request: async () => {
        calls += 1;
        return jsonResponse(body);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.equal(result.decision, "blocked");
    assert.equal(result.status, "UNAVAILABLE");
    assert.equal(calls, 2);
    assert.deepEqual(sleeps, [20000]);
  }
});

test("stale SHA is never accepted even when status is OK", async () => {
  let calls = 0;
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 2,
    request: async () => {
      calls += 1;
      return jsonResponse(payload([prEntry({ commit: { sha: OTHER_SHA } })]));
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "blocked");
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [20000]);
});

test("eventual fresh OK after a stale SHA passes", async () => {
  const responses = [
    payload([prEntry({ commit: { sha: OTHER_SHA } })]),
    payload([prEntry()]),
  ];
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => jsonResponse(responses.shift()),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.deepEqual(result, {
    decision: "needs_review",
    status: "OK",
    number: "3",
    revision: SHA,
  });
  assert.deepEqual(sleeps, [20000]);
});

test("pending gate retries until OK", async () => {
  const responses = [
    payload([prEntry({ status: { qualityGateStatus: "NONE" } })]),
    payload([prEntry()]),
  ];
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => jsonResponse(responses.shift()),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "needs_review");
  assert.equal(result.status, "OK");
  assert.deepEqual(sleeps, [20000]);
});

test("wrong PR key and missing PR entry retry then fail closed", async () => {
  for (const body of [payload([prEntry({ key: "4" })]), payload([])]) {
    let calls = 0;
    const sleeps = [];
    const result = await reviewPullRequest({
      number: "3",
      revision: SHA,
      attempts: 3,
      request: async () => {
        calls += 1;
        return jsonResponse(body);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.equal(result.decision, "blocked");
    assert.equal(result.status, "UNAVAILABLE");
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [20000, 20000]);
  }
});

test("service failures retry with bounded budget", async () => {
  let calls = 0;
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 3,
    request: async () => {
      calls += 1;
      if (calls === 1) throw new Error("network down");
      if (calls === 2)
        return { ok: false, status: 302, json: async () => ({}) };
      return jsonResponse(payload([prEntry()]));
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "needs_review");
  assert.equal(result.status, "OK");
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [20000, 20000]);
});

test("persistent service failure blocks after the budget", async () => {
  let calls = 0;
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 2,
    request: async () => {
      calls += 1;
      throw new Error("service unavailable");
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "blocked");
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [20000]);
});

test("retry budget is capped at 18 calls", async () => {
  let calls = 0;
  const sleeps = [];
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 99,
    request: async () => {
      calls += 1;
      return jsonResponse(payload([]));
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(result.decision, "blocked");
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(calls, 18);
  assert.equal(sleeps.length, 17);
  assert.ok(sleeps.every((ms) => ms === 20000));
});

test("malformed and ambiguous payloads fail closed without retry", async () => {
  const cases = [
    ["missing list", {}],
    ["non-array list", { pullRequests: {} }],
    ["null payload", null],
    ["duplicate PR key", payload([prEntry(), prEntry()])],
    [
      "uppercase SHA",
      payload([prEntry({ commit: { sha: SHA.toUpperCase() } })]),
    ],
    ["commit not object", payload([prEntry({ commit: "abc" })])],
    ["status not object", payload([prEntry({ status: "OK" })])],
    [
      "unknown status type",
      payload([prEntry({ status: { qualityGateStatus: 7 } })]),
    ],
    ["null entry", payload([null])],
  ];

  for (const [label, body] of cases) {
    let calls = 0;
    const sleeps = [];
    const result = await reviewPullRequest({
      number: "3",
      revision: SHA,
      attempts: 3,
      request: async () => {
        calls += 1;
        return jsonResponse(body);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.equal(result.decision, "blocked", label);
    assert.equal(result.status, "MALFORMED", label);
    assert.equal(calls, 1, label);
    assert.deepEqual(sleeps, [], label);
  }

  let calls = 0;
  const result = await reviewPullRequest({
    number: "3",
    revision: SHA,
    request: async () => {
      calls += 1;
      return {
        ok: true,
        json: async () => {
          throw new Error("bad json");
        },
      };
    },
    sleep: async () => {},
  });
  assert.equal(result.decision, "blocked");
  assert.equal(result.status, "MALFORMED");
  assert.equal(calls, 1);
});

test("invalid inputs fail closed before any request", async () => {
  const cases = [
    { number: "0", revision: SHA },
    { number: "-1", revision: SHA },
    { number: "01", revision: SHA },
    { number: "abc", revision: SHA },
    { number: 0, revision: SHA },
    { number: "3", revision: SHA.toUpperCase() },
    { number: "3", revision: "a".repeat(39) },
    { number: "3", revision: `${SHA}\n` },
    { number: "3", revision: SHA, attempts: 0 },
    { number: "3", revision: SHA, attempts: 1.5 },
    { number: "3", revision: SHA, request: null },
  ];

  for (const input of cases) {
    let calls = 0;
    const result = await reviewPullRequest({
      ...input,
      request:
        input.request === null
          ? null
          : async () => {
              calls += 1;
              return jsonResponse(payload([prEntry()]));
            },
      sleep: async () => {},
    });
    assert.deepEqual(result, { decision: "invalid", status: "INVALID" });
    assert.equal(calls, 0);
  }
});

test("a later attempt cannot pass on a cached earlier decision", async () => {
  let calls = 0;
  const request = async () => {
    calls += 1;
    if (calls === 1) return jsonResponse(payload([prEntry()]));
    return jsonResponse(payload([]));
  };
  const first = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 2,
    request,
    sleep: async () => {},
  });
  assert.equal(first.decision, "needs_review");

  const second = await reviewPullRequest({
    number: "3",
    revision: SHA,
    attempts: 2,
    request,
    sleep: async () => {},
  });
  assert.equal(second.decision, "blocked");
  assert.equal(second.status, "UNAVAILABLE");
  assert.equal(calls, 3);
});

test("CLI exits nonzero for invalid input without echoing environment values", async () => {
  const cli = fileURLToPath(new URL("../src/pr-gate.mjs", import.meta.url));
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli], {
      env: {
        ...process.env,
        PR_NUMBER: "secret-number",
        PR_HEAD_SHA: "secret-sha",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });

  assert.equal(result.code, 1);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, "STATUS: INVALID\nACTION: BLOCKED\n");
  assert.ok(!result.stdout.includes("secret"));
});
