# RoundTrip

RoundTrip checks whether a transformation silently changes your data. One CSV travels through ExcelJS, JavaScript JSON and Pandas. An Omega crew diagnoses the losses, asks Tirion for a constrained column policy and checks the repaired exports against the original values.

## Start here, judges

**19,696,128 shared synthetic orders. Zero remaining findings in all three pipelines. Export held for the data owner.** On December 23, 2026 UTC, Omega completed a 6h10m follow-up using **signed-in Tirion with ChatGPT `gpt-6.3-astra`** without Nexus. ExcelJS recorded 53,001,105 baseline findings, JavaScript JSON 30,022,290 and Pandas 21,337,472. Each checked the same orders.

All six hourly reviews returned `CONTINUE`. The code gate passed with `OK`. The final reviewer chose `INSPECT_POLICY`, leaving the verdict at `needs_review`. The data owner must decide how to treat `NA`, blanks and `NULL` before export.

| What to see | Where to look |
| --- | --- |
| Completed follow-up, `50d7d46` | [Read the newspaper](https://xuefeng-zhu.github.io/RoundTrip/follow-up/) · [PDF](https://xuefeng-zhu.github.io/RoundTrip/follow-up/RoundTrip.pdf) · [Full run log](https://github.com/Xuefeng-Zhu/RoundTrip/tree/gh-pages/runs/50d7d46) |
| Archived evidence | [Report](evidence/night-50d7d46/report.json) · [Edition](evidence/night-50d7d46/edition.json) · [Compressed events](evidence/night-50d7d46/events.jsonl.gz) · [Run details and hashes](#follow-up-run-record) |
| English demo, 2:40 | [Watch from the start](https://www.youtube.com/watch?v=4mLEtn92Elo) · [Restart at 0:49](https://www.youtube.com/watch?v=4mLEtn92Elo&t=49s) · [PR #5 replay at 1:08](https://www.youtube.com/watch?v=4mLEtn92Elo&t=68s) |
| [PR #6](https://github.com/Xuefeng-Zhu/RoundTrip/pull/6) automatic repair handoff | [Omega blocked merge](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/51265208020/job/158356542646) · [Reviewed patch](https://github.com/Xuefeng-Zhu/RoundTrip/commit/6088a6f61735b6401a1d8a1d769d9e497857dbf1) · [Repair receipt](evidence/shift-build/sonar-a.json) · [Sonar passed](https://github.com/Xuefeng-Zhu/RoundTrip/runs/158358284101) · [Omega OK](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/51265628174/job/158357924846) |
| PR #5 repair in the video | [Failed Omega check](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/51256684308/job/158328738454) · [Repair patch](https://github.com/Xuefeng-Zhu/RoundTrip/commit/069f4cb255b581b33954ae43a0b160bac844e4ee) · [Receipt](evidence/pr5-repair.json) · [Build handoffs](evidence/sprint.md) |
| Real unit prices | [Retail receipt](evidence/retail.json) · [Reproduce the study](examples/retail.md) |
| Earlier issue in the video, `1d40d65` | [December 23 newspaper](https://xuefeng-zhu.github.io/RoundTrip/1d40d65/) · [Independent supplement](https://xuefeng-zhu.github.io/RoundTrip/1d40d65/#supplement) · [35,922 events in 6h10](https://github.com/Xuefeng-Zhu/RoundTrip/tree/gh-pages/runs/1d40d65) · [Older paper](https://xuefeng-zhu.github.io/RoundTrip/post/9f4edb5/) |
| Check it yourself | [Offline checks with `npm run judge:all`](#reproduce-on-node-24-macos-or-linux) · [Rerun the live sweep](#signed-in-tirion-runtime) · [SonarQube Cloud on main](https://sonarcloud.io/dashboard?id=Xuefeng-Zhu_RoundTrip) · [Local PR watch](#watch-an-open-pr) |

The video shows PR #5 and the blocked `1d40d65` run. PR #6 and the `50d7d46` follow-up came after filming. The earlier verdict remains blocked.

### Reproduce on Node 24 (macOS or Linux)

Start at the root of a clean, full Git clone checked out at the sprint release.

```sh
npm ci --ignore-scripts
npm run judge:all
```

Omega checks receipt consistency, runs selected regression tests, verifies the three earlier archives, rebuilds both newspapers and kills and resumes a real ExcelJS sweep. After installation the checks run offline without Python or model calls.

- `npm run follow-up` works standalone without installing dependencies. Open `runs/follow-up/index.html`. The [PDF](https://xuefeng-zhu.github.io/RoundTrip/follow-up/RoundTrip.pdf) is published online.
- `npm run morning:latest` checks the original three runs and rebuilds the issue in the video and its supplement at `runs/latest/index.html` without installing dependencies.
- `npm run judge` runs just the short offline recovery test after installation. The [video at 0:49](https://www.youtube.com/watch?v=4mLEtn92Elo&t=49s) shows a [separate short test](evidence/morning-recovery.jsonl) interrupted before verification. Both kills occurred outside the overnight sweeps.

| Start (UTC) | Revision | Shared orders | Hourly checks | Final decision |
| --- | --- | ---: | --- | --- |
| Dec 23, 06:00 | [50d7d46](evidence/night-50d7d46/) | 19,696,128 | 6 continue | Inspect policy |
| Dec 22, 19:21 | [1d40d65](evidence/night-1d40d65/) | 18,377,216 | 3 continue, 3 unconfirmed | Blocked |
| Dec 22, 08:13 | [9f4edb5](evidence/night-9f4edb5/) | 16,381,440 | 6 continue | Inspect policy |
| Dec 22, 00:16 | [79fda4e](evidence/night-79fda4e/) | 17,965,056 | 6 unconfirmed | Inspect policy |

All dates are in 2026. `npm run morning` also regenerates the [9f4edb5 edition](evidence/night-9f4edb5/morning.pdf) as `runs/morning/morning.html`.

### Repair handoff after filming

**PR #6 automated the repair handoff.** In the video, an operator started `--repair` on PR #5. On PR #6 the operator launched `watch:pr` locally before analysis. Acceptance passed at `650a7cfbde1e9597d700a31cb09c34f5abd27f46`, but Sonar flagged two implicit sorts in `exactKeys` in `examples/follow-up.mjs` (S2871). Omega blocked the merge.

The watcher detected `ERROR` and called Tirion Workspace once without a manual `--repair`. It parsed the changed script without running it, verified the hashes and ran `git apply --check`. The merge stayed blocked.

Claude Opus 5.5 reviewed the patch via Kiro CLI. The operator checked it and pushed `6088a6f` after 150 local tests passed. The fix added an explicit comparator and kept every assertion intact. Public Sonar analysis passed and Omega confirmed `OK`.

The [first local rewatch](evidence/shift-gate/lookup.json) stopped at the GitHub lookup without producing a patch. The operator restarted the watch for the new SHA. It [confirmed `OK` and `needs_human_review`](evidence/shift-gate/ok.json). A reviewer still controls the merge.

Compare the digest below with `patchSha256` in the [generated repair receipt](evidence/shift-build/sonar-a.json).

```sh
git diff 650a7cf 6088a6f -- examples/follow-up.mjs | shasum -a 256
```

**Four real prices became zero.** In 4 of 541,909 rows from [Chen, D. (2015), UCI Online Retail](https://doi.org/10.24432/C5BW33), a candidate JSON export rounded £0.001 per unit to zero with `Number(price.toFixed(2))`. Keeping the source JavaScript number through JSON gave **0 differences** against the parsed values. The study compared quantity and unit price by worksheet row. It did not observe a merchant’s exporter or establish financial loss. The data owner still needs to decide how to handle fractions of a penny. The dataset license is [“CC BY 4.0”](https://creativecommons.org/licenses/by/4.0/), separate from the code license.

### Previous issue shown in the video

**18,377,216 synthetic orders. Zero remaining discrepancies. Export blocked.** On December 23 UTC, the verifier finished all 35,893 batches across three pipelines in 6 hours 10 minutes. The second hourly recommendation conflicted with the measurements. Hours 5 and 6 had no usable review and the final decision was unconfirmed. The [original machine report](evidence/night-1d40d65/report.json) still says blocked.

The [later review](evidence/night-1d40d65/recheck.json) used Claude Opus 5.5 via Kiro CLI on three saved summaries. It returned CONTINUE twice and INSPECT_POLICY at the end. Hour 2 remains unresolved. A data owner must decide whether “NA”, a blank and “NULL” have different meanings.

## What changes in the sample

| Pipeline | Example from the same 12 orders | Baseline findings | After repair |
| --- | --- | ---: | ---: |
| ExcelJS | Two different IDs ending in 678 and 679 become the same numeric cell value | 36 | 0 |
| JavaScript JSON | Parsing an exact integer token rounds it before serialization | 22 | 0 |
| Pandas | `00501` becomes `501`. The strings `NA`, `NULL` and an empty note all become missing values | 15 | 0 |

These are measured findings on synthetic data. A single row can have multiple findings. The all-text control preserves identifiers but fails all 12 amount checks in each pipeline. The repaired amounts sum to 4,495.99.

## How Omega and Tirion work together

- **Local development.** Pass allowed file paths to `npm run --silent develop -- <files>` and supply the task on standard input ([workflow](evidence/develop.md)). For a manual Sonar repair, run `npm run --silent develop -- --repair <PR> <files>`. Inspect the patch and rerun all required checks, including Sonar, for every new HEAD.
- **First gate failure.** On [PR #5](https://github.com/Xuefeng-Zhu/RoundTrip/pull/5) at `79fa99c`, tests passed, but Sonar S4036 flagged Git’s inherited `PATH`, triggering the [Omega block](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/51256684308/job/158328738454) on merge. An operator manually started `--repair`. Omega handed the finding to Tirion, which produced a scoped patch using `/usr/bin/git` and a fixed `PATH` ([repair receipt](evidence/pr5-repair.json)). All 114 tests passed and the fresh gate returned `OK`.
- **Runtime smoke test.** A [separate live smoke](evidence/tirion-smoke/report.json) with signed-in Tirion checked 2,560 shared synthetic orders and reported zero remaining discrepancies and `CHECK_SONAR` with no gate configured. The earlier `1d40d65` run predates the PR workflow. Its findings are unchanged.
- **PR #5.** Omega `runCrew` handed edits to Tirion Build with signed-in ChatGPT and Workspace-only access. Kiro CLI (Claude Opus 5.5) only reviewed. See the sanitized [handoffs](evidence/omega-tirion.jsonl), including unsuccessful attempts, and the [patch receipt](evidence/develop-receipt.json) for that sprint’s README edit. GitHub does not enforce who wrote the code.
- **PR #4.** Kiro also contributed code on that earlier PR. See [the original attribution](#evidence-and-scope).
- **Original build.** A local [Omega workflow](evidence/build.md) handed scoped changes to Tirion running on Fireworks Nexus Auto. Omega recorded the changed files and checked their syntax. The [handoff log](evidence/build-handoffs.jsonl) connects each session to the [Tirion edit record](evidence/tirion-build.json). Independent tests and review followed.
- **Run.** Runs are offline by default. With `--live`, Fireworks Nexus Auto is the default. Setting `ROUNDTRIP_CREW=tirion` opts into [read-only Tirion with signed-in ChatGPT](#signed-in-tirion-runtime). Omega passes Scout’s diagnosis to Tirion, validates the proposed types, writes the exports and compares them with the original CSV. [Recovery evidence](evidence/adapters.jsonl) shows a separate short run resuming at verification after a process kill.
- **Review.** On pull requests to main, [CI](.github/workflows/checks.yml) calls the [Omega PR workflow](src/pr-gate.mjs). It checks the public SonarQube Cloud result for the PR number, base and exact head SHA. An error, invalid response or timeout fails the job. A passing result requests human review. This read-only gate needs no secrets in CI. It never starts a repair. A separate GitHub ruleset on main requires a PR, PR acceptance, the SonarCloud analysis and this Omega check before merge.

### Sprint provenance

Run `node examples/receipts.mjs` from a full Git checkout of this sprint’s release. The earlier PR #5 predates this audit. The audit matches each committed source change to an unsigned worker receipt by checking the file’s SHA-256 hashes before and after the edit (`null` before an addition). This checks content consistency only. It cannot verify signer identity, worker execution or GitHub enforcement.

### Watch an open PR

An operator must start [the watcher](src/watch-pr.mjs) locally for each commit. Starting it authorizes one repair attempt for the named scope. It is not a background service or part of a data run.

Use Node 24 on macOS or Linux, `npm ci --ignore-scripts`, `/usr/bin/git` and Tirion CLI on `PATH`. Sign in locally to the `chatgpt` Build profile with access to `gpt-6.3-astra`. The [worker](src/develop-worker.mjs) requires sandbox support. Keep temporary storage outside the checkout. CI environments are rejected.

Run from the clean repository root on a pushed feature branch with `origin` set to `Xuefeng-Zhu/RoundTrip`. The PR must be open and unmerged, from that same repository to `main`. Replace the placeholders with its number and 1–20 distinct [allowed paths](src/develop-source.mjs) covering all unresolved findings. Use fresh output paths outside the checkout.

```sh
npm run --silent watch:pr -- <number> <file ...> > ../repair.patch 2> ../receipt.json
```

1. Omega checks the GitHub PR branch and exact head SHA against local HEAD before and after polling public Sonar. It matches the PR number, `main` base and target if present, and full SHA. It polls up to 18 times, 20 seconds apart. Only `OK` exits 0 and requests human review without a patch. Invalid, stale or unavailable results cannot authorize a repair.
2. On `ERROR`, [the repair step](src/develop.mjs) rechecks the gate before and after validating the unresolved Sonar rules, files and line numbers. It automatically hands the findings to Tirion once in a temporary copy of committed source. Manual and watched repairs share a local claim per PR and SHA under the Git directory’s `roundtrip-repairs`. An optional `ROUNDTRIP_REPAIR_DIR` must name a dedicated, private, owner-controlled absolute directory outside the checkout. A failed worker still consumes the claim.
3. The watcher checks scope, file and patch hashes and `git apply --check`. Omega also checks changed `.js` and `.mjs` files as modules with `node --check` and parses `package.json` if changed. These syntax-only checks never execute patch data. The watcher then rechecks GitHub and local HEAD before releasing a patch. **Every `ERROR` stays blocked and exits 1**, even when `receipt.json` says validation passed. The receipt records the outcome on stderr. Only a validated proposal goes to stdout. The watcher never executes or applies the patch, edits the checkout, approves or merges.
4. A reviewer inspects the patch and receipt. The operator applies only approved edits, runs `npm test -- --test-concurrency=2` with the [full test setup](#compare-the-pipelines), then commits and pushes the reviewed diff if tests pass. Start a fresh watch for the new exact SHA. Require all branch checks and PR acceptance before merge.

## Compare the pipelines

Use Node.js 24 and Python 3.11+ on macOS or Linux. Python is required for the Pandas adapter and the full test suite. The individual ExcelJS and JSON demos only need Node.

```sh
npm ci --ignore-scripts
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --require-hashes --only-binary=:all: -r requirements.txt
npm test
npm run compare
```

Open **runs/demo-all/report.html** locally. Select a pipeline to compare source, baseline and repaired values. Inspect the findings and the all-text control, or download the report JSON. The demo performs real transformations and runs the Omega workflow with deterministic agent responses. No account is needed.

```sh
npm run demo
node src/cli.mjs demo --adapter json
node src/cli.mjs demo --adapter pandas
node src/cli.mjs demo --adapter all --input orders.csv --out runs/orders
node src/cli.mjs shift --adapter all --minutes 0.12 --out runs/short
```

Use `ROUNDTRIP_PYTHON` to select a Python interpreter outside the active environment. The default adapter is `exceljs`. An all-pipeline run stores separate baseline, all-text and repaired files in each adapter's subdirectory. JSON runs also save `wire.json` with the original integer literals. Reuse a run directory only with the same options, inputs and version.

- ExcelJS writes XLSX workbooks and loads them back from bytes.
- The JSON fixture emits exact unquoted integer identifiers with Node's `JSON.rawJSON`. The repair uses the reviver's `context.source` to retain their digits as strings. It requires the original payload. Lost digits cannot be recovered from an already rounded number.
- Pandas reads the CSV in a Python subprocess. The baseline pins only the ID column to text. The repair disables default missing-value recognition, reads text explicitly and converts the monetary column. A typed JSON matrix captures each DataFrame for comparison.

The exact header is `order_id,zip,amount,note` in that order. Use UTF-8, unique string IDs, text ZIP codes, plain signed amounts with at most 12 integer digits and two fractional digits, and CSV quoting for notes. Currency symbols, exponents, negative zero and ambiguous decimal formats are rejected. Workbooks are built in memory. Use small, non-sensitive inputs. The input, reports and checkpoint state contain row data.

## Bring your own transformation

Run `node examples/catalog.mjs` for a product table with SKU strings, booleans, empty descriptions, nulls and stock counts. [The example](examples/catalog.mjs) intentionally converts types in its baseline and demonstrates a lossless path.

[Define an adapter](src/adapters/index.mjs) with an ID, display label, file extension, `encode(source, mode, policy)` returning bytes or text and `decode(data)` returning an array of rows with a header. Both methods may be asynchronous. Modes are `baseline`, `control` and `repair`. Use trusted local code only.

- [auditTable](src/adapters/table.mjs) accepts a table with arbitrary unique string headers. It checks ordered rows, missing or extra columns, types and exact scalar values. Run it on the original typed data before a lossy conversion. It does not infer business rules or generate repairs for arbitrary schemas.
- [auditAdapter](src/adapters/index.mjs) and [buildSteps](src/pipeline.mjs) accept custom adapters for the four-field order CSV. For a trusted Node integration pass the adapter list to `buildSteps`. The CLI exposes only the built-in adapters. Monetary comparison uses source cents and checks that output amounts remain numeric.

## What runs overnight

A short demo catches known conversions. A sustained run tries fresh combinations of edge cases and tests whether hourly reviews remain available and consistent over time. The earlier `1d40d65` run exposed review failures even while every repaired batch passed. Agents interpret patterns, propose a policy and flag decisions for people. Deterministic checks measure each loss and reject unsafe proposals. No model vote can erase a discrepancy.

1. **Scan** runs the selected pipelines. A separate verifier parses the source CSV and compares each decoded output.
2. **Scout** diagnoses aggregate symptoms under Omega orchestration. **Tirion** receives the diagnosis and schema requirements in an empty temporary workspace. It proposes a four-field JSON policy. An allowlist rejects extra fields and unsafe mappings.
3. **Verify** applies the proposed policy to the original source, writes a separate all-text control, decodes each result and checks ID uniqueness, exact text, row counts, cell types and money against source cents.
4. **Sweep** generates 512 fresh synthetic orders per seed and tests baseline and repaired exports. Cases include 16–20 digit identifiers, refunds, upper-bound amounts, padded ZIPs, multiline text, whitespace and Unicode. Each batch advances one durable cursor after every selected pipeline finishes. Orders are counted once per batch. ID losses are summed across pipelines and broken out in the report. A repaired discrepancy halts the sweep. The hourly reviewer sees aggregate counts only. It can request investigation or recommend continuing. A missing, malformed or contradictory response is recorded as UNCONFIRMED with a reason. Raw model responses and errors stay out of the hourly log. These checks are advisory. The measured repair checks stop the sweep on a discrepancy.
5. **Reviewer** chooses a follow-up action after the sweep. The program checks it against the measured facts. A mismatch at final review, unavailable final reviewer, failed data check or failed configured gate blocks the result. A clean run still needs human approval. RoundTrip never merges code or overwrites the source.

### Signed-in Tirion runtime

Both live paths use the Future AGI Omega [AgentWorkflowRunner](src/workflow.mjs). For a Nexus-free run, install Tirion CLI (target version 0.6.0.998) on `PATH` and sign in to the `chatgpt` Build profile. Use a fresh output directory. This example uses the default profile and model explicitly.

```sh
ROUNDTRIP_CREW=tirion \
TIRION_BUILD_PROVIDER_PROFILE=chatgpt \
TIRION_BUILD_BASE_MODEL=gpt-6.3-astra \
node src/cli.mjs shift --adapter json --minutes 0.05 --live --out runs/tirion-smoke
```

Without `--live`, responses are deterministic and the run is labeled offline. With this opt-in, Scout, policy, hourly (after each elapsed hour) and final review use separate read-only `tirion --mode ask --build-provider-profile chatgpt --build-base-model gpt-6.3-astra --access manual --prompt-permission-mode fail-on-ask --format result-json --no-memory-auto-save --no-subagents --prompt -` calls in empty private directories. Only schema, aggregate measurements and the short diagnosis are needed, never source rows. This is not a coding session. Sign-in and model access are required. There is no API-key fallback. Leave `ROUNDTRIP_BACKUP_MODEL` unset. The smoke run is too short for hourly review.

For the 370-minute follow-up, start from a clean checkout of `50d7d46d5babba192e2c2a268cc12f893dbb9eec`. Complete the [Node and Python setup](#compare-the-pipelines) there and choose a fresh output directory. The [Sonar gate](#sonarqube-cloud) requires the latest `main` analysis to match local HEAD exactly. Once that analysis moves to another revision, the historical checkout returns `UNVERIFIED` and blocks export. Use the [archived report](evidence/night-50d7d46/report.json) for the original gate result.

```sh
ROUNDTRIP_CREW=tirion \
TIRION_BUILD_PROVIDER_PROFILE=chatgpt \
TIRION_BUILD_BASE_MODEL=gpt-6.3-astra \
ROUNDTRIP_SONAR_PROJECT=Xuefeng-Zhu_RoundTrip \
node src/cli.mjs shift --adapter all --minutes 370 --live --out runs/tirion-370
```

Repeat the same command to resume. `run.json`, events and the report identify the crew, profile and model. Switching them requires a new directory. Check the final verdict, negative control and Sonar status in `report.html`. `INSPECT_POLICY` requests human review. Export still requires approval.

### Default live runtime

With `ROUNDTRIP_CREW` unset, [live agents](src/agents.mjs) use Fireworks Nexus Auto as the model provider. Install and configure Tirion for the Fireworks profile and provide `FIREWORKS_API_KEY` via the process environment. With an authenticated Nexus CLI, run the following in a private shell with tracing off.

```sh
export FIREWORKS_API_KEY="$(nexus key export)"
export TIRION_BUILD_PROVIDER_PROFILE=fireworks
export TIRION_BUILD_BASE_MODEL=auto
node src/cli.mjs shift --minutes 0.05 --live --out runs/smoke
node src/cli.mjs shift --adapter all --minutes 370 --out runs/night-all --live
```

The last command runs a 370-minute sweep in `runs/night-all`. Live runs consume inference credits. The sweep always uses generated data, even if the initial sample comes from `--input`. Timing uses elapsed process time across saved batches. The log records wall-clock timestamps. A short test provides no evidence of six hours of operation.

## Pull the plug

Run this in a fresh directory. Wait for `PAUSED`, then terminate only the child you launched. The pause is a reproducible point for an actual process kill.

```sh
node src/cli.mjs demo --out runs/crash --pause-before verify &
pid=$!
# After PAUSED
kill -KILL "$pid"
wait "$pid" || true
node src/cli.mjs demo --out runs/crash
cat runs/crash/events.jsonl
```

The same run resumes at verify. Omega checkpoints record the next node. Atomic step results cover the window between tool completion and the next checkpoint. Work interrupted before persistence may repeat. This includes an in-flight inference call. Changed input or options, a live writer, corrupt state and a prior explicit workflow failure stop reuse. A successful rerun checks saved artifacts and exits without rewriting them.

## SonarQube Cloud

[RoundTrip on SonarQube Cloud](https://sonarcloud.io/dashboard?id=Xuefeng-Zhu_RoundTrip) uses automatic analysis and the built-in Sonar way quality gate. The first scan established the baseline. Tirion addressed three S8786 findings in the policy reader, report filename formatter and cents comparison.

To include the live gate result in an otherwise offline demo, run this from a clean checkout of the analyzed main revision. Use the same project key and revision when resuming.

```sh
ROUNDTRIP_SONAR_PROJECT=Xuefeng-Zhu_RoundTrip node src/cli.mjs demo --out runs/gate
```

[Gate lookup](src/gate.mjs) requires the latest main analysis revision to match local HEAD and queries its analysis ID. A missing key displays UNCHECKED. A configured project without a matching public analysis displays UNVERIFIED and blocks the result. The gate covers the source revision. The proposed JSON policy is separately checked locally.

## Evidence and scope

### Follow-up run record

Omega run `run-mxzq4xyv-4c5902e1` started on December 23, 2026 at `06:00:44.023Z` on `50d7d46d5babba192e2c2a268cc12f893dbb9eec`. The completion event occurred at `12:11:05.944Z`. The report records `endedAt` as `12:11:06.034Z`. Sonar returned `OK` for analysis ID `5376cefb-110a-4b34-87d7-ac935017a6ba`.

The sweep took 22,200,367 ms. The 38,498 events include 38,469 batches with consecutive unique seeds `1000`–`39468`. Each batch supplied 512 synthetic orders shared across all three adapters.

| Full event log | SHA-256 |
| --- | --- |
| `events.jsonl` | `fa5bdefe6c47cefe3e42466eb3df8f53be7599ace0ab413798b21d72658af7f2` |
| `events.jsonl.gz` | `a9a8abb1c3a532c1e91eeba3d1bcd20662f1717977b9a5a5692d0d1534ba5f71` |

### Earlier recovery tests and build credits

- [Three-pipeline recovery log](evidence/adapters.jsonl) and [results](evidence/adapters.json) record a separate short live test on the adapter branch. After an actual SIGKILL, verification resumed without repeating Scout or Tirion. Each pipeline processed the same 6,144 generated orders across 12 batches with zero remaining discrepancies. Sonar was unchecked for this local test. The earlier long-running ExcelJS workflow and this test are distinct.

- [Recovery log](evidence/recovery.jsonl) and [measured output](evidence/recovery.json) come from a short live run on synthetic data. A SIGKILL after repair was followed by a fresh process. Scan, Scout and repair each started once. The three-second sweep checked 22,528 orders in 44 batches, measured 11,812 lost distinct IDs in the default export and zero repaired discrepancies. The gate was unchecked.
- [Tirion build record](evidence/tirion-build.json) lists successful patch operations by session from Tirion's JSONL stream. Raw prompts, transcripts, credentials and local paths are omitted. Tirion was the primary coding agent for the original implementation. Kiro CLI (Claude Opus 5.5) handled the retrospective and contributed the subsequent judge command, archive checks and reviewer fallback. Codex coordinated the work, integrated modules, adjusted the checks and report, and performed independent acceptance.
- The recovery tests and overnight sweeps use only synthetic orders. The separate [retail study](examples/retail.md) uses public data. None of these tests changes upstream records. A local round trip cannot guarantee how every spreadsheet client will display or edit a workbook.

Built for [Night Shift](https://www.wemakedevs.org/hackathons/nightshift). [MIT license](LICENSE).

## Review interruptions

Both reviews log a limited reason code. HTTP 402 means **payment-required**. Check Nexus plan coverage for the entire shift before starting. A 401 or 403 indicates an access problem. RoundTrip makes one extra attempt for temporary network errors, timeouts, rate limits and selected server errors, waiting 1–10 seconds. A longer Retry-After ends the check. An answer that conflicts with the measurements remains unconfirmed. Final review failures still block the export.

For the [previous December 23 edition in the video](https://xuefeng-zhu.github.io/RoundTrip/1d40d65/), download its [original report](https://xuefeng-zhu.github.io/RoundTrip/1d40d65/report.json). Preview the missing reviews locally with Node 24 and the project dependencies installed.

```sh
node examples/recheck-1d40d65.mjs report.json
```

After Nexus access is restored, adding `--live` spends inference credits and prints a **separate retrospective** for hours 5 and 6 and the ambiguous final review. The command checks the published file digest before sending aggregate summaries, uses the Sonar status recorded during the run, and skips hour 2 because its answer conflicted with the measurements. It never updates the original log, publication or blocked verdict.

### Optional backup for future Nexus reviews

Leave `ROUNDTRIP_BACKUP_MODEL` unset to keep the single-provider path. To opt in, export a supported OpenAI Chat Completions model ID in `ROUNDTRIP_BACKUP_MODEL` and supply `OPENAI_API_KEY` privately before a new live shift. [Example settings](.env.example) are for reference. RoundTrip reads the shell environment. The model ID is recorded to prevent changing reviewers mid-run.

Only an unavailable primary review can trigger the second provider. Omega sends the same aggregate summary to OpenAI. Both providers can incur charges. No row data goes to the backup. A contradictory or invalid vote never triggers a second vote. The logs and report record the primary failure category, backup model, backup attempts and any backup failure. A failed or inconsistent final review still blocks export. Scout and Tirion retain their original requirements. This option did not run during the archived shift or its Kiro recheck.
