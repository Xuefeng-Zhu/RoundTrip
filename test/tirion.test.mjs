import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createCrew, requestRepair, tirionRuntime } from "../src/agents.mjs";
import { buildSteps, runFinalReview } from "../src/pipeline.mjs";
import { runHourlyReview } from "../src/sweep.mjs";

const env = { ROUNDTRIP_CREW: "tirion" };
const policy = { order_id: "text", zip: "text", amount: "decimal", note: "text" };
const totals = { batches: 2, orders: 1024, losses: 1200, remaining: 0 };
const summary = {
  phase: "final",
  repaired: { counts: { findings: 0 } },
  sonar: "OK",
  allTextNegativeControl: { observedNumericTypeFailures: 2, expectedNumericTypeFailures: 2 },
};

function fixture(t) {
  const dir = mkdtempSync(join(import.meta.dirname, "tirion-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "tirion");
  const log = join(dir, "calls");
  const fake = (body) => writeFileSync(bin, `#!/usr/bin/env node
    import('node:fs').then(fs => {
    const prompt = fs.readFileSync(0, 'utf8');
    const keys = Object.keys(process.env).filter(k => k.endsWith('_API_KEY'));
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({args:process.argv.slice(2), prompt, keys,
      customHome:process.env.TIRION_HOME === ${JSON.stringify(join(dir, "profile"))},
      stateHome:process.env.XDG_STATE_HOME === ${JSON.stringify(join(dir, "state"))},
      files:fs.readdirSync('.')}) + '\\n');
    const answer = (final_text, overrides = {}) => console.log(JSON.stringify({
      provider: 'openai_codex', configured_model: 'gpt-6.3-astra', effective_model: 'gpt-6.3-astra',
      exit_code: 0, outcome: {status: 'completed'}, final_text, ...overrides
    }));
    ${body}
    });
  `, { mode: 0o700 });
  fake(`if (prompt.includes('You are Scout')) answer('Keep IDs as text.');
    else if (prompt.includes('mapping exactly')) answer(${JSON.stringify(JSON.stringify(policy))});
    else if (prompt.includes('CONTINUE')) answer('CONTINUE');
    else answer('CHECK_SONAR');`);
  const calls = () => readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
  return { dir, bin, fake, calls, crew: createCrew(env, { bin }) };
}

test("Tirion is explicit, pinned and incompatible with API backup", () => {
  assert.equal(tirionRuntime({}), null);
  for (const invalid of [
    { ROUNDTRIP_CREW: "typo" },
    { TIRION_BUILD_PROVIDER_PROFILE: "fireworks" },
    { TIRION_BUILD_BASE_MODEL: "auto" },
    { TIRION_BUILD_BASE_MODEL: "gpt-6 --unsafe" },
    { ROUNDTRIP_BACKUP_MODEL: "gpt-4o" },
  ]) assert.throws(() => createCrew({ ...env, ...invalid }));
});

test("four Tirion roles use private ask calls and aggregate prompts", async (t) => {
  const { crew, calls } = fixture(t);
  const steps = buildSteps({ live: true, crew, save() {} });
  assert.deepEqual(steps.map(s => s.name), ["scan", "scout", "repair", "verify", "review"]);
  const before = { orders: 1, findings: [{ field: "zip", value: "private-row" }] };
  const scout = await steps[1].run({ pipelines: [{ label: "ExcelJS", before }] });
  assert.equal(scout.diagnosis, "Keep IDs as text.");
  assert.deepEqual((await steps[2].run(scout)).policy, policy);
  const hourly = await runHourlyReview({ hour: 1, totals, hourlyReview: crew.review });
  assert.equal(hourly.review, "CONTINUE");
  const final = await runFinalReview({ ...summary, sonar: "UNCHECKED" }, crew.review);
  assert.equal(final.verdict, "needs_review");
  const recorded = calls();
  assert.equal(recorded.length, 4);
  assert.match(recorded[1].prompt, /Keep IDs as text/);
  assert.doesNotMatch(recorded[2].prompt, /sonar/i);
  for (const { args, prompt, keys, files } of recorded) {
    assert.deepEqual(files, []);
    assert.deepEqual(keys, []);
    assert.ok(args.includes("--ephemeral"));
    assert.equal(args[args.indexOf("--deny-tool") + 1], "*");
    assert.doesNotMatch(prompt, /private-row|nexus/i);
    for (const pair of ["--mode ask", "--access manual", "--format result-json",
      "--prompt-permission-mode fail-on-ask", "--build-provider-profile chatgpt",
      "--build-base-model gpt-6.3-astra", "--prompt -", "--no-subagents", "--no-memory-auto-save"])
      assert.ok(args.join(" ").includes(pair), pair);
  }
});

test("Tirion requires a completed result from the configured provider and model", async (t) => {
  const { crew, fake, bin } = fixture(t);
  for (const override of [
    "provider: undefined", "provider: 'fireworks'",
    "configured_model: undefined", "configured_model: 'gpt-5'",
    "effective_model: undefined", "effective_model: 'gpt-5'",
    "exit_code: undefined", "exit_code: 1", "exit_code: '0'",
    "outcome: undefined", "outcome: {}", "outcome: {status: 'failed'}",
  ]) {
    fake(`answer('Keep IDs as text.', {${override}})`);
    await assert.rejects(crew.diagnose({}), /Invalid Tirion runtime result/, override);
  }
  fake("answer(42)");
  await assert.rejects(crew.diagnose({}), /Missing final_text/);
  const other = createCrew({ ...env, TIRION_BUILD_BASE_MODEL: "gpt-5" }, { bin });
  fake("answer('Keep IDs as text.')");
  await assert.rejects(other.diagnose({}), /Invalid Tirion runtime result/);
  fake("answer('Keep IDs as text.', {configured_model: 'gpt-5', effective_model: 'gpt-5'})");
  assert.equal(await other.diagnose({}), "Keep IDs as text.");
});

test("default Nexus repair still accepts a final_text-only envelope", async (t) => {
  const { bin, fake, calls } = fixture(t);
  fake(`console.log(${JSON.stringify(JSON.stringify({ final_text: JSON.stringify(policy) }))})`);
  assert.deepEqual(await requestRepair({}, { bin, runtime: null }), policy);
  assert.ok(!calls()[0].args.includes("--ephemeral"));
  assert.ok(!calls()[0].args.includes("--deny-tool"));
});

test("Tirion refuses missing output, unsafe policy, malformed and conflicting votes", async (t) => {
  const { crew, fake } = fixture(t);
  for (const body of ["answer(' ')", "console.log('{}')", "console.log('raw-error')",
    "console.error('raw-error'); process.exit(1)", "answer('x'.repeat(301))"]) {
    fake(body);
    await assert.rejects(crew.diagnose({}), e => !e.message.includes("raw-error"));
  }
  fake(`answer(${JSON.stringify(JSON.stringify({ ...policy, zip: "decimal" }))})`);
  const steps = buildSteps({ live: true, crew });
  await assert.rejects(steps[2].run({ diagnosis: "Keep IDs as text." }), /Rejected policy/);
  for (const vote of ["", "INVESTIGATE", "INSPECT_POLICY extra", "APPROVE"]) {
    fake(`answer(${JSON.stringify(vote)})`);
    const result = await runFinalReview(summary, crew.review);
    assert.equal(result.reviewerAction, "UNCONFIRMED");
    assert.equal(result.verdict, "blocked");
    assert.doesNotMatch(JSON.stringify(result), /extra|APPROVE|nexus/i);
    const hourly = await runHourlyReview({ hour: 1, totals, hourlyReview: crew.review });
    assert.equal(hourly.review, "UNCONFIRMED");
  }
});

test("CLI binds live resumes to the effective profile and model, never offline", (t) => {
  const { dir, calls } = fixture(t);
  const out = join(dir, "run");
  const run = (extra = {}, flags = ["--live"]) => spawnSync(process.execPath,
    ["src/cli.mjs", "demo", "--adapter", "json", "--out", out, ...flags], {
      encoding: "utf8", timeout: 30000,
      env: { ...env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir, HOME: dir,
        TIRION_HOME: join(dir, "profile"), XDG_STATE_HOME: join(dir, "state"),
        OPENAI_API_KEY: "fake-key", FIREWORKS_API_KEY: "fake-key", ...extra },
    });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const read = file => readFileSync(join(out, file), "utf8");
  const report = JSON.parse(read("report.json"));
  assert.equal(report.mode, "live");
  assert.equal(report.verdict, "needs_review");
  assert.deepEqual(report.runtime, tirionRuntime(env));
  assert.deepEqual(JSON.parse(read("run.json")).config.runtime, report.runtime);
  assert.match(read("report.html"), /Tirion CLI.*chatgpt.*gpt-6\.3-astra/);
  assert.doesNotMatch(read("events.jsonl") + read("report.json"), /nexus|fake-key/i);
  assert.match(run({ TIRION_BUILD_BASE_MODEL: "gpt-6.3-astra" }).stdout, /already complete/);
  assert.match(run({ TIRION_BUILD_BASE_MODEL: "gpt-5" }).stderr, /changed config/);
  assert.notEqual(run({ TIRION_BUILD_PROVIDER_PROFILE: "fireworks" }).status, 0);
  assert.notEqual(run({ ROUNDTRIP_CREW: "nexus" }).status, 0);
  assert.notEqual(run({}, []).status, 0);
  assert.equal(calls().length, 3);
  assert.ok(calls().every(call => call.customHome && call.stateHome && !call.keys.length));
});

test("completed live Nexus runs resume without runtime metadata", (t) => {
  const { dir } = fixture(t);
  const out = join(dir, "run");
  const run = (...flags) => spawnSync(process.execPath,
    ["src/cli.mjs", "demo", "--adapter", "json", "--out", out, ...flags], {
      encoding: "utf8", timeout: 30000, env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir },
    });
  // Seed the artifacts offline; only the saved config and report record live mode.
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const state = JSON.parse(readFileSync(join(out, "run.json"), "utf8"));
  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
  assert.equal(state.config.runtime, undefined);
  assert.equal(report.runtime, undefined);
  state.config.live = true;
  report.mode = "live";
  writeFileSync(join(out, "run.json"), JSON.stringify(state));
  writeFileSync(join(out, "report.json"), JSON.stringify(report));
  const resumed = run("--live");
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(resumed.stdout, /already complete \(live\)/);
});
