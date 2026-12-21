// Durable, crash-safe crew workflow built on @future-agi/omega-core.
// Each crew role is a real registered tool whose execute() delegates to the
// caller-supplied step function. Every step's effect is memoized to disk
// atomically BEFORE the tool returns, so a kill in the window between a
// tool's completion and the persisted Omega checkpoint never repeats
// completed work on resume.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
} from "@future-agi/omega-core";

const OUTPUT_NODE = "final";
const checkpointFile = (dir) => join(dir, "checkpoint.json");
const completedFile = (dir) => join(dir, "completed.json");
const failedFile = (dir) => join(dir, "failed.json");
const effectsDir = (dir) => join(dir, "effects");
const safe = (name) => name.replace(/[^A-Za-z0-9._-]/g, "_");
const effectFile = (dir, name) => join(effectsDir(dir), `${safe(name)}.json`);

function atomicWriteJson(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, "utf8");
  renameSync(tmp, file);
}

function tryReadJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }
}

function emit(onEvent, event) {
  if (typeof onEvent === "function") onEvent(event);
}

function validateCrew(runId, steps) {
  if (typeof runId !== "string" || runId.length === 0) {
    throw new Error("runCrew: runId must be a non-empty string");
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error("runCrew: steps must be a non-empty array");
  }
  const names = [];
  steps.forEach((step, index) => {
    if (!step || typeof step !== "object") {
      throw new Error(`runCrew: steps[${index}] must be an object`);
    }
    if (typeof step.name !== "string" || step.name.length === 0) {
      throw new Error(
        `runCrew: steps[${index}].name must be a non-empty string`,
      );
    }
    if (
      !/^[a-z][a-z0-9_]*$/i.test(step.name) ||
      step.name === "input" ||
      step.name === OUTPUT_NODE
    ) {
      throw new Error(`runCrew: step name "${step.name}" is reserved`);
    }
    if (names.includes(step.name)) {
      throw new Error(`runCrew: duplicate step name "${step.name}"`);
    }
    if (typeof step.run !== "function") {
      throw new Error(
        `runCrew: step "${step.name}" must have a run() function`,
      );
    }
    names.push(step.name);
  });
  return names;
}

// Always validate runId and step names/order against the saved run.
function validateSaved(saved, runId, names, what) {
  if (
    !saved ||
    typeof saved !== "object" ||
    typeof saved.runId !== "string" ||
    !Array.isArray(saved.steps) ||
    saved.runId !== runId ||
    saved.steps.length !== names.length ||
    saved.steps.some((name, index) => name !== names[index])
  ) {
    throw new Error(
      `runCrew: ${what} run does not match runId "${runId}" or step names/order`,
    );
  }
}

function loadSavedRun(dir, runId, names) {
  const failed = tryReadJson(failedFile(dir));
  if (failed !== undefined) {
    validateSaved(failed, runId, names, "failed");
    throw new Error(
      `runCrew: run "${runId}" previously failed; failing closed`,
    );
  }
  const saved = tryReadJson(checkpointFile(dir));
  if (saved === undefined) return undefined;
  validateSaved(saved, runId, names, "checkpointed");
  const checkpoint = saved.checkpoint;
  if (!checkpoint || typeof checkpoint !== "object" || !checkpoint.state) {
    throw new Error(
      `runCrew: saved run "${runId}" has an empty checkpoint; failing closed`,
    );
  }
  const status = checkpoint.status ?? checkpoint.phase;
  if (typeof status === "string" && /fail|error|abort|cancel/i.test(status)) {
    throw new Error(
      `runCrew: saved run "${runId}" has status "${status}"; failing closed`,
    );
  }
  return saved;
}

function readMemo(dir, runId, name) {
  const memo = tryReadJson(effectFile(dir, name));
  if (memo === undefined || memo.runId !== runId) return undefined;
  return memo.value;
}

function requireMemo(dir, runId, name) {
  const value = readMemo(dir, runId, name);
  if (value === undefined) {
    throw new Error(`runCrew: missing memoized effect for step "${name}"`);
  }
  return value;
}

function registerCrewTools({ registry, dir, runId, names, steps, onEvent }) {
  names.forEach((name, index) => {
    const previousName = index === 0 ? undefined : names[index - 1];
    registry.register(
      tool({
        name,
        description: `Crew role "${name}".`,
        inputSchema: { runId: "string" },
        execute: async (args) => {
          if (args?.runId !== runId) {
            throw new Error(
              `runCrew: step "${name}" received runId ${JSON.stringify(args?.runId)}; expected "${runId}"`,
            );
          }
          const memoized = readMemo(dir, runId, name);
          if (memoized !== undefined) {
            emit(onEvent, { type: "reused", step: name });
            return memoized;
          }
          // First step gets { runId }; later steps get the actual JSON value
          // returned by the previous crew tool, unwrapped from
          // nodes.<prev>.content by the step's argument template; the
          // memoized effect is the fallback when node state lacks it.
          const previous =
            previousName === undefined
              ? { runId }
              : args.previous !== undefined
                ? args.previous
                : requireMemo(dir, runId, previousName);
          const value = await steps[index].run(previous);
          atomicWriteJson(effectFile(dir, name), { runId, step: name, value });
          return value;
        },
      }),
    );
  });
}

function crewGraph(names) {
  return defineWorkflow({
    id: "roundtrip-crew",
    name: "RoundTrip crew",
    steps: [
      inputStep(),
      ...names.map((name, index) =>
        toolStep(name, name, {
          arguments: {
            runId: "{{input.runId}}",
            ...(index === 0
              ? {}
              : { previous: `{{nodes.${names[index - 1]}.content}}` }),
          },
        }),
      ),
      outputStep(OUTPUT_NODE, {
        inputFrom: `nodes.${names[names.length - 1]}.content`,
      }),
    ],
  });
}

function nextStepName(checkpoint, names) {
  return (
    (checkpoint?.nextNodeIds ?? []).find((id) => names.includes(id)) ?? null
  );
}

/**
 * Run a durable crew workflow. `steps` is an ordered array of
 * `{ name, run: async (previousJson) => json }` roles. The first step
 * receives `{ runId }`; each later step receives the JSON value returned by
 * the previous step. Returns the last JSON value.
 */
export async function runCrew({ dir, runId, steps, onEvent }) {
  const names = validateCrew(runId, steps);
  mkdirSync(effectsDir(dir), { recursive: true });
  const saved = loadSavedRun(dir, runId, names);

  // Never replay a completed successful run.
  const completed = tryReadJson(completedFile(dir));
  if (completed !== undefined) {
    validateSaved(completed, runId, names, "completed");
    for (const name of names) emit(onEvent, { type: "reused", step: name });
    emit(onEvent, { type: "completed", step: names[names.length - 1] });
    return completed.value;
  }
  // A kill between a successful run and its completed marker leaves a
  // "finished" checkpoint: reuse the memoized effects, never replay.
  if (saved?.checkpoint?.phase === "finished") {
    const value = requireMemo(dir, runId, names[names.length - 1]);
    atomicWriteJson(completedFile(dir), { runId, steps: names, value });
    for (const name of names) emit(onEvent, { type: "reused", step: name });
    emit(onEvent, { type: "completed", step: names[names.length - 1] });
    return value;
  }

  const tools = new ToolRegistry();
  registerCrewTools({ registry: tools, dir, runId, names, steps, onEvent });
  const providers = new ProviderRegistry();
  const handleRunnerEvent = (event) => {
    if (!event || event.kind !== "workflow.checkpointed") return;
    atomicWriteJson(checkpointFile(dir), {
      runId,
      steps: names,
      checkpoint: event.checkpoint,
    });
    emit(onEvent, {
      type: "checkpoint",
      step: nextStepName(event.checkpoint, names),
    });
  };
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools, providers }),
    // Our per-step effect memos own durability; the tool journal would
    // refuse the deliberate re-run of a step killed mid-flight.
    journal: false,
    onEvent: handleRunnerEvent,
  });
  const graph = crewGraph(names).workflow;

  try {
    let result;
    if (saved) {
      emit(onEvent, {
        type: "resumed",
        step: nextStepName(saved.checkpoint, names),
      });
      result = await runner.resume(
        graph,
        { input: saved.checkpoint.state.input },
        { checkpoint: saved.checkpoint },
      );
    } else {
      emit(onEvent, { type: "started", step: names[0] });
      result = await runner.run(graph, { input: { runId } });
    }
    // Run status must be checked: failed (or refused) runs fail closed.
    if (result?.status !== "succeeded") {
      if (result?.status === "failed" || result?.status === "refused") {
        atomicWriteJson(failedFile(dir), { runId, steps: names });
      }
      throw new Error(
        `runCrew: workflow run ended with status "${result?.status ?? "unknown"}"`,
      );
    }
    const value =
      result.output !== undefined
        ? result.output
        : requireMemo(dir, runId, names[names.length - 1]);
    atomicWriteJson(completedFile(dir), { runId, steps: names, value });
    emit(onEvent, { type: "completed", step: names[names.length - 1] });
    return value;
  } catch (error) {
    atomicWriteJson(failedFile(dir), { runId, steps: names });
    throw error;
  }
}
