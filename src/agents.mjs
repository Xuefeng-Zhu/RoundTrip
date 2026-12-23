import { spawn } from "node:child_process";
import { chmod, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOmega, chatCompletionsModel } from "@future-agi/omega-core";
import { isBackupModel } from "./review.mjs";

const POLICY_KEYS = ["order_id", "zip", "amount", "note"];
const TYPES = new Set(["text", "decimal"]);
const MAX_OUTPUT = 256 * 1024;
const SCOUT =
  "You are Scout. Diagnose only the supplied pipelines from aggregate counts. ExcelJS infers numeric codes, JavaScript JSON.parse rounds large numeric identifiers and Pandas read_csv can infer numeric ZIPs and null notes. Do not invent data or make release decisions. Advise Tirion about column types in one short sentence.";
const REVIEWER =
  "Return only one action word. INVESTIGATE if repaired findings or remaining discrepancies exist or if observed negative control failures differ from expected. Otherwise choose CHECK_SONAR if sonar is not OK or INSPECT_POLICY if sonar is OK. No prose or markdown.";
const HOURLY_REVIEWER =
  "Return only one action word. Respond INVESTIGATE if remaining is positive. Respond CONTINUE if remaining is 0. Baseline ID losses are expected even when they exceed orders. Respond with exactly CONTINUE or INVESTIGATE. No prose or markdown.";
const HOURLY_FIELDS = [
  "phase",
  "hour",
  "batches",
  "orders",
  "losses",
  "remaining",
  "lossesMeaning",
  "remainingMeaning",
];
const hourlySummary = (summary) => {
  const out = {};
  for (const key of HOURLY_FIELDS)
    if (summary && Object.hasOwn(summary, key)) out[key] = summary[key];
  return out;
};

const clip = (text) => {
  const value = text.trim();
  return value.length > 1600 ? value.slice(0, 1599) + "…" : value;
};

function textOf(content) {
  const output = Array.isArray(content)
    ? content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("")
    : content;
  if (typeof output === "string") return output;
  return typeof output?.text === "string" ? output.text : "";
}

const askAgent = (app) => async (agentId, summary) => {
  const result = await app.run(agentId, JSON.stringify(summary), {
    signal: AbortSignal.timeout(90000),
  });
  const text = textOf(result.content);
  if (!text.trim())
    throw Object.assign(new Error("Agent returned no output"), {
      code: "EMPTY_RESPONSE",
    });
  return clip(text);
};

// Nexus and the backup see exactly the same aggregate summary.
const reviewWith = (ask) => (summary) =>
  summary?.phase === "hourly"
    ? ask("hourly-reviewer", hourlySummary(summary))
    : ask("reviewer", summary);

const OPENAI_BASE_URL = "https://api.openai.com/v1";
const BACKUP_PROVIDER = "openai-backup";
const backupAgent = (id, instructions) => ({
  id,
  name: id,
  model: BACKUP_PROVIDER,
  instructions,
  tools: [],
});
const configError = (message) =>
  Object.assign(new Error(message), { code: "BACKUP_CONFIG" });

// Explicit opt-in: returns null unless ROUNDTRIP_BACKUP_MODEL is set.
// Only reviews use it; Scout and repair stay on Nexus and Tirion.
export function createBackupReviewer(env = process.env, overrides = {}) {
  const model = env?.ROUNDTRIP_BACKUP_MODEL;
  if (model === undefined || model === "") return null;
  if (env.ROUNDTRIP_CREW === "tirion")
    throw configError("Tirion crew does not support a backup reviewer");
  if (!isBackupModel(model))
    throw configError("ROUNDTRIP_BACKUP_MODEL must be an OpenAI model id");
  const apiKey = env.OPENAI_API_KEY;
  if (typeof apiKey !== "string" || !apiKey.trim())
    throw configError("OPENAI_API_KEY is required for the backup reviewer");
  const createModel = overrides.createModel ?? chatCompletionsModel;
  const createApp = overrides.createApp ?? createOmega;
  const provider = createModel({
    id: BACKUP_PROVIDER,
    model,
    baseUrl: OPENAI_BASE_URL,
    apiKey,
    retry: false,
  });
  const app = createApp({
    // requestReview owns retries. The runtime has a separate default retry loop.
    modelRetry: false,
    providers: [provider],
    agents: [
      backupAgent("reviewer", REVIEWER),
      backupAgent("hourly-reviewer", HOURLY_REVIEWER),
    ],
    maxTurns: 2,
  });
  return { model, ask: reviewWith(askAgent(app)) };
}

// Resolve defaults before the run is created. Only public identifiers belong
// in the resume key, never the CLI environment or its sign-in state.
export function tirionRuntime(env = process.env) {
  const crew = env.ROUNDTRIP_CREW || "nexus";
  if (crew === "nexus") return null;
  if (crew !== "tirion") throw new Error("Unknown ROUNDTRIP_CREW");
  if (env.ROUNDTRIP_BACKUP_MODEL)
    throw new Error("Tirion crew does not support a backup reviewer");
  const providerProfile = env.TIRION_BUILD_PROVIDER_PROFILE ?? "chatgpt";
  const model = env.TIRION_BUILD_BASE_MODEL ?? "gpt-6.3-astra";
  if (
    providerProfile !== "chatgpt" ||
    typeof model !== "string" ||
    !/^gpt-[0-9][a-z0-9.-]{0,58}$/.test(model)
  )
    throw new Error("Expected the chatgpt Build profile and an explicit GPT model");
  return Object.freeze({ crew, providerProfile, model });
}

export function createTirionCrew(env = process.env, { bin } = {}) {
  const runtime = tirionRuntime(env);
  if (!runtime) return null;
  const options = { runtime, bin };
  const ask = (instructions, summary, limit) =>
    requestText(`${instructions}\n${JSON.stringify(summary)}`, options, limit);
  return {
    runtime,
    async diagnose(summary) {
      const text = await ask(
        `${SCOUT} Under 300 characters, plain text only.`,
        summary,
        299,
      );
      if (/[\r\n]/.test(text)) throw new Error("Invalid Scout response");
      return text;
    },
    repair: (summary) => requestRepair(summary, options),
    review: (summary) =>
      summary?.phase === "hourly"
        ? ask(HOURLY_REVIEWER, hourlySummary(summary), 32)
        : ask(REVIEWER, summary, 32),
  };
}

export function createCrew(env = process.env, overrides = {}) {
  const tirion = createTirionCrew(env, overrides);
  if (tirion) return tirion;
  const apiKey = env?.FIREWORKS_API_KEY;
  if (typeof apiKey !== "string" || !apiKey.trim())
    throw Object.assign(new Error("FIREWORKS_API_KEY is required"), {
      code: "MISSING_KEY",
    });
  const createModel = overrides.createModel ?? chatCompletionsModel;
  const createApp = overrides.createApp ?? createOmega;
  const provider = createModel({
    id: "nexus",
    model: "auto",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    apiKey,
    retry: false,
  });
  const app = createApp({
    // requestReview owns retries. The runtime has a separate default retry loop.
    modelRetry: false,
    providers: [provider],
    agents: [
      {
        id: "scout",
        name: "scout",
        model: "nexus",
        instructions: SCOUT,
        tools: [],
      },
      {
        id: "reviewer",
        name: "reviewer",
        model: "nexus",
        instructions: REVIEWER,
        tools: [],
      },
      {
        id: "hourly-reviewer",
        name: "hourly-reviewer",
        model: "nexus",
        instructions: HOURLY_REVIEWER,
        tools: [],
      },
    ],
    maxTurns: 2,
  });
  const ask = askAgent(app);
  return {
    diagnose: (summary) =>
      ask("scout", {
        ...summary,
        responseFormat:
          "One sentence only under 300 characters, no headings, Markdown or tables.",
      }),
    review: reviewWith(ask),
  };
}

const stripFence = (text) => {
  let t = text.trim();
  if (t.startsWith("```") && t.endsWith("```")) {
    t = t.slice(3, -3).trim();
    t = t.replace(/^json/i, "").trim();
  }
  return t;
};
function parsePolicy(text) {
  let obj;
  try {
    obj = JSON.parse(stripFence(text));
  } catch {
    throw new Error("Invalid policy JSON");
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    throw new Error("Policy must be an object");
  const keys = Object.keys(obj);
  if (
    keys.length !== POLICY_KEYS.length ||
    !POLICY_KEYS.every((key) => Object.hasOwn(obj, key))
  )
    throw new Error("Invalid policy shape");
  if (POLICY_KEYS.some((key) => !TYPES.has(obj[key])))
    throw new Error("Invalid policy value");
  return {
    order_id: obj.order_id,
    zip: obj.zip,
    amount: obj.amount,
    note: obj.note,
  };
}
const repairPrompt = (summary) =>
  [
    "Return ONLY a plain JSON object mapping exactly these keys: order_id, zip, amount, note.",
    'Each value must be "text" or "decimal". Infer each type from the supplied schema and Scout diagnosis; do not guess from names or use outside data.',
    "Do not edit files, run commands, or include prose/markdown. The JSON is proposed policy code for the converter.",
    "Schema and counts:",
    JSON.stringify(summary),
  ].join("\n");
async function repairCwd(cwd) {
  if (!cwd) {
    const dir = await mkdtemp(path.join(tmpdir(), "tirion-repair-"));
    await chmod(dir, 0o700);
    return { dir, owned: true };
  }
  const dir = path.resolve(cwd);
  const info = await stat(dir);
  if (!info.isDirectory()) throw new Error("Repair cwd must be a directory");
  if ((info.mode & 0o077) !== 0) throw new Error("Repair cwd must be private");
  if ((await readdir(dir)).length !== 0)
    throw new Error("Repair cwd must be empty");
  return { dir, owned: false };
}
function runTirion(bin, cwd, prompt, runtime) {
  // Let the signed-in CLI locate its own profile, without inheriting API keys.
  const env = runtime ? {} : process.env;
  const args = [];
  if (runtime) {
    const allowed = [
      "HOME", "TIRION_HOME", "PATH", "USER", "LANG", "TMPDIR",
      "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME",
    ];
    for (const key of allowed) if (process.env[key]) env[key] = process.env[key];
    args.push(
      "--ephemeral",
      "--deny-tool", "*",
      "--build-provider-profile", runtime.providerProfile,
      "--build-base-model", runtime.model,
    );
    prompt =
      "Read-only. Use only this prompt. No tools, files, memory, subagents or export approval.\n" +
      prompt;
  }
  args.push(
    "--mode",
    "ask",
    "--access",
    "manual",
    "--prompt-permission-mode",
    "fail-on-ask",
    "--format",
    "result-json",
    "--no-subagents",
    "--no-memory-auto-save",
    "--prompt",
    "-",
  );
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        env,
      });
    } catch {
      reject(new Error("Unable to start Tirion"));
      return;
    }
    let stdout = "";
    let bytes = 0;
    let settled = false;
    let timer;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      err ? reject(err) : resolve(value);
    };
    timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      finish(new Error("Tirion timed out"));
    }, 150000);
    const onData = (out) => (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT) {
        try {
          child.kill("SIGKILL");
        } catch {}
        finish(new Error("Tirion output limit exceeded"));
      } else if (out) stdout += chunk.toString("utf8");
    };
    child.stdout.on("data", onData(true));
    child.stderr.on("data", onData(false));
    child.on("error", () => finish(new Error("Unable to start Tirion")));
    child.on("close", (code) =>
      code !== 0 ? finish(new Error("Tirion failed")) : finish(null, stdout),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}
async function requestText(prompt, { cwd, bin = "tirion", runtime }, limit) {
  const { dir, owned } = await repairCwd(cwd);
  try {
    const stdout = await runTirion(bin, dir, prompt, runtime);
    let envelope;
    try {
      envelope = JSON.parse(stdout);
    } catch {
      throw new Error("Invalid Tirion result envelope");
    }
    if (runtime && (
      envelope?.provider !== "openai_codex" ||
      envelope.configured_model !== runtime.model ||
      envelope.effective_model !== runtime.model ||
      envelope.exit_code !== 0 ||
      envelope.outcome?.status !== "completed"
    ))
      throw new Error("Invalid Tirion runtime result");
    const text = envelope?.final_text;
    if (
      envelope?.error || envelope?.success === false || envelope?.ok === false ||
      envelope?.is_error || /fail|error|abort|cancel|refus/i.test(envelope?.status)
    )
      throw new Error("Tirion failed");
    if (typeof text !== "string" || !text.trim())
      throw Object.assign(new Error("Missing final_text"), { code: "EMPTY_RESPONSE" });
    if (text.length > limit) throw new Error("Tirion response too long");
    return text.trim();
  } finally {
    if (owned) await rm(dir, { recursive: true, force: true });
  }
}

export async function requestRepair(summary, { runtime = tirionRuntime(), cwd, bin } = {}) {
  const limit = runtime ? 512 : MAX_OUTPUT;
  const text = await requestText(repairPrompt(summary), { runtime, cwd, bin }, limit);
  return parsePolicy(text);
}
