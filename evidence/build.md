# How a change reached review

The development workflow ran in a local harness outside the checkout. It used the same [Omega runner](../src/workflow.mjs) as the order pipeline. It is separate from the six-hour sweep. A supervisor selected the tasks, reviewed the changes, refined the copy and layout, wired CI and ran acceptance. The workflow never pushed code.

1. **Scope** recorded the Git base, local task name and SHA-256 of the instructions. Several tasks shared a working tree. The base is the starting commit, not a digest of all uncommitted edits.
2. **Tirion** ran in build mode with the Fireworks profile and model `auto` via Nexus. The harness checked the provider and model from the CLI stream header. It collected only successful `apply_patch` and `write_file` operations for the build log.
3. **Syntax** checked each returned module with `node --check`. A successful handoff only means that the worker wrote a file and the module parsed. Acceptance included the CLI, corrupted archives, a browser print preview, actual adapter comparisons and the PR checks.

The [events](build-handoffs.jsonl) are interleaved by UTC timestamp. Filter on `runId` and match the `changed.session` field to `session_id` in the [edit record](tirion-build.json). For example, `build-dawngate` wrote the PR workflow and its tests. `build-dawnintegrity` added file checks after a missing checkpoint escaped the semantic verifier. `build-dawnletter` replaced the first layout. The worker for `build-dawncoverage` wrote a regression test with a missing brace. Its log stops at the syntax checkpoint with no `syntax-ok` or completion. The supervisor requested a focused fix through `build-dawnfix`. Each task has its own checkpoint directory. This retry required an explicit decision. Session counts include edits that were later revised. Raw prompts and transcripts are private.

## Build harness

This is the local orchestration code used for those sessions, formatted for reading. The paths refer to the surrounding development workspace. The local launcher configured the authenticated provider, passed the task on standard input and redirected the Tirion JSONL stream to a private file. This listing documents the build and is not part of the installed CLI.

```js
import { runCrew } from "../../outputs/RoundTrip/src/workflow.mjs";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { once } from "node:events";
const task = process.argv[2];
if (!/^[a-z0-9-]+$/.test(task)) throw new Error("task id");
const dir = "work/ops/omega-" + task,
  runId = "build-" + task;
mkdirSync(dir, { recursive: false });
const write = (obj) => {
  appendFileSync(
    dir + "/events.jsonl",
    JSON.stringify({ ts: new Date().toISOString(), runId, ...obj }) + "\n",
  );
  console.log(JSON.stringify(obj));
};
function edits() {
  const calls = new Map(),
    files = [];
  let session;
  for (const line of readFileSync("work/ops/" + task + ".jsonl", "utf8")
    .trim()
    .split("\n")) {
    const { type, data: d } = JSON.parse(line);
    if (type === "stream_header") {
      if (d.provider !== "fireworks" || d.model !== "auto")
        throw Error("provider");
      session = d.session_id;
    }
    if (
      type === "tool_call_started" &&
      ["apply_patch", "write_file"].includes(d.name)
    )
      calls.set(d.call_id, d.arguments.operations ?? [d.arguments]);
    if (type === "tool_call_completed" && d.status === "Success")
      for (const q of calls.get(d.call_id) ?? []) files.push(q.path);
  }
  if (!files.length) throw Error("No edits");
  return { session, files: [...new Set(files)], edits: files.length };
}
const steps = [
  {
    name: "scope",
    run: async () => ({
      base: execFileSync(
        "git",
        ["-C", "outputs/RoundTrip", "rev-parse", "HEAD"],
        { encoding: "utf8" },
      ).trim(),
      task,
      plan: createHash("sha256")
        .update(readFileSync("work/ops/" + task + ".txt"))
        .digest("hex"),
    }),
  },
  {
    name: "tirion",
    run: async (input) => {
      write({
        type: "handoff",
        ...input,
        provider: "fireworks",
        model: "auto",
      });
      const child = spawn("/bin/bash", ["work/ops/build.sh", input.task], {
        stdio: "ignore",
      });
      const [code] = await once(child, "exit");
      if (code !== 0) throw Error("Tirion exit " + code);
      const result = edits();
      write({ type: "changed", ...result });
      return result;
    },
  },
  {
    name: "syntax",
    run: async ({ files }) => {
      for (const path of files) {
        if (!/^(src|test|examples)\/[a-z0-9.-]+\.mjs$/.test(path))
          throw Error("unexpected file");
        execFileSync("node", ["--check", "outputs/RoundTrip/" + path]);
      }
      write({ type: "syntax-ok", files });
      return { files };
    },
  },
];
await runCrew({ dir, runId, steps, onEvent: write });
```

## How the gate changed the code

In [PR #2](https://github.com/Xuefeng-Zhu/RoundTrip/pull/2), Sonar flagged path and logging issues in the [first verifier](https://github.com/Xuefeng-Zhu/RoundTrip/commit/dfb61214e39688488b54de882a43a77c192185d7). [The fix](https://github.com/Xuefeng-Zhu/RoundTrip/commit/37c242b4dc9dbea13309bcef5f17855c12463fa7) restricted inputs to bundled files and logged validated values. The later head `9f4edb5` passed and became the overnight revision.

The [PR workflow](../src/pr-gate.mjs) now checks Sonar's PR record against the actual head SHA from GitHub. A one-attempt local check of closed PR #2 returned `blocked / UNAVAILABLE` for the older `37c242b` and `needs_review / OK` for `9f4edb5`. The former means the result no longer matched that revision. It says nothing about its historical quality score. CI retries pending analyses before blocking.

## Recorded restart

The [short run in the demo](morning-recovery.jsonl) used a local working tree and synthetic input. Its Sonar result was unchecked. The capture process waited for the pause before verification, sent SIGKILL to its own child and checked the exit signal. The log records the pause and the new process resuming at verify. The saved repair had unchanged contents and modification time. Nine batches of 512 orders yielded 4,608 orders with zero remaining discrepancies. This test is separate from the overnight evidence.

On [PR #3](https://github.com/Xuefeng-Zhu/RoundTrip/pull/3), [the first CI run](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/51105419616) blocked while Sonar had no matching result. The next change gave the same 18 requests a longer window. Sonar returned OK for `a354035` with two S7773 suggestions. The supervisor passed both to Tirion through `build-dawnsonar` and reran acceptance. A prior OK cannot clear a different commit.
