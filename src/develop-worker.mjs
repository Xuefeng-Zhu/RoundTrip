import { spawnSync } from "node:child_process";
import { requireValid, text } from "./develop-source.mjs";

const edits = new Set(["apply_patch", "write_file"]);
const tools = [...edits, "read_slice", "grep", "glob", "list_dir", "definition_search"];
const model = "gpt-6.3-astra";
const profile = "chatgpt";

export function build(cwd, prompt, spawn = spawnSync, environment = process.env) {
  const env = {};
  for (const key of ["HOME", "USER", "PATH", "LANG", "TMPDIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TIRION_HOME"]) {
    if (environment[key]) env[key] = environment[key];
  }
  const result = spawn("tirion", [
    "--mode", "build", "--access", "workspace", "--shell-sandbox", "required",
    "--build-provider-profile", profile, "--build-base-model", model,
    "--prompt-permission-mode", "fail-on-ask", "--no-subagents", "--ephemeral", "--no-memory-auto-save",
    ...tools.flatMap(name => ["--allow-tool", name]),
    "--timeout", "600", "--format", "jsonl", "--prompt", "-",
  ], { cwd, env, input: prompt, timeout: 615000, killSignal: "SIGKILL",
    maxBuffer: 16 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"] });
  requireValid(!result.error && !result.signal && result.status === 0);
  return parseStream(text(result.stdout, 16 * 1024 * 1024));
}

function headerReport(data) {
  const { provider, effective_configuration: config } = data;
  requireValid(provider === "openai_codex" && data.model === model && config?.provider_profile === profile);
  for (const [key, expected] of [["permission_mode", "fail-on-ask"], ["session_mode", "build"]]) {
    requireValid(Object.hasOwn(data, key) || Object.hasOwn(config, key));
    if (Object.hasOwn(data, key)) requireValid(data[key] === expected);
    if (Object.hasOwn(config, key)) requireValid(config[key] === expected);
  }
  return { provider, model, attempted: 0, succeeded: 0 };
}

function trackTool(type, data, calls, report) {
  const { call_id: id, name } = data;
  if (type === "tool_call_started") {
    requireValid(typeof id === "string" && id && !calls.has(id) && tools.includes(name));
    calls.set(id, name);
    if (edits.has(name)) report.attempted++;
    return;
  }
  const active = calls.get(id);
  requireValid(type === "tool_call_completed" && active && (!Object.hasOwn(data, "name") || name === active));
  requireValid(data.status === "Success");
  calls.set(id, null); // Keep completed IDs reserved.
  if (edits.has(active)) report.succeeded++;
}

export function parseStream(stream) {
  const calls = new Map();
  let report;
  let completed = false;
  for (const line of stream.replace(/\r?\n$/, "").split(/\r?\n/)) {
    const record = JSON.parse(line);
    const type = record.type ?? record.event ?? record.kind;
    const { data } = record;
    requireValid(!completed && typeof type === "string" && /^[a-z_]+$/.test(type));
    requireValid(!/(error|failed|cancel|timeout|aborted)/.test(type));
    if (type === "stream_header") {
      requireValid(!report);
      report = headerReport(data);
      continue;
    }
    requireValid(report);
    if (type.startsWith("tool_")) trackTool(type, data, calls, report);
    if (type === "run_outcome") {
      requireValid(data.outcome?.status === "completed");
      completed = true;
    }
  }
  requireValid(completed && ![...calls.values()].some(Boolean) && report.succeeded > 0);
  return report;
}
