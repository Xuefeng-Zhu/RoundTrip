# RoundTrip

RoundTrip checks whether a transformation silently changes your data. One CSV travels through ExcelJS, JavaScript JSON and Pandas. An Omega crew diagnoses the losses, asks Tirion for a constrained column policy and checks the repaired exports against the original values.

| Pipeline | Example from the same 12 orders | Baseline findings | After repair |
| --- | --- | ---: | ---: |
| ExcelJS | Two different IDs ending in 678 and 679 become the same numeric cell value | 36 | 0 |
| JavaScript JSON | Parsing an exact integer token rounds it before serialization | 22 | 0 |
| Pandas | `00501` becomes `501`. The strings `NA`, `NULL` and an empty note all become missing values | 15 | 0 |

These are measured findings on synthetic data. A single row can have multiple findings. The all-text control preserves identifiers but fails all 12 amount checks in each pipeline. The repaired amounts sum to 4,495.99.

## Morning report · 22 December

[One-page PDF](evidence/night-9f4edb5/morning.pdf) · [Run, logs and verification](evidence/night-9f4edb5/README.md) · [Build handoffs](evidence/build-handoffs.jsonl)

**Should `NA` and `NULL` stay in the notes?** The proposed rule preserves both strings. A person who knows what the notes mean still needs to confirm that choice.

In **6 hours 10 minutes**, each pipeline processed the same **16,381,440 synthetic orders**. All 31,995 batches passed the repair checks. Six hourly reviews recommended continuing. The final reviewer requested a policy check. These results belong to [revision 9f4edb5](https://github.com/Xuefeng-Zhu/RoundTrip/commit/9f4edb5dd3ebde3a9914fc3be85e0d8e1e257f85). The [previous run](evidence/night-79fda4e/README.md) had six unconfirmed reviews. We separated the hourly decisions from the final policy and Sonar review before the next run.

[![Order export review with the two rounded IDs, the proposed notes policy and the three pipeline totals](evidence/night-9f4edb5/morning.png)](evidence/night-9f4edb5/morning.pdf)

With Node.js 24, verify both archives and regenerate the current view of the December 22 run offline. Open **runs/morning/morning.html** and expand the hourly reviews. No credentials, dependencies or live model calls are required for this command.

```sh
npm run morning
```

Every new `shift` also writes its own `morning.html` alongside the detailed `report.html`. Keep these files private when running on your own data.

## How Omega and Tirion work together

- **Build.** A local [Omega workflow](evidence/build.md) handed scoped changes to Tirion running on Fireworks Nexus Auto. Omega recorded the changed files and checked their syntax. The [handoff log](evidence/build-handoffs.jsonl) connects each session to the [Tirion edit record](evidence/tirion-build.json). Independent tests and review followed.
- **Run.** Omega passes Scout’s diagnosis to Tirion, validates the proposed types, writes the exports and compares them with the original CSV. [Recovery evidence](evidence/adapters.jsonl) shows a separate short run resuming at verification after a process kill.
- **Review.** On pull requests to main, [CI](.github/workflows/checks.yml) calls the [Omega PR workflow](src/pr-gate.mjs). It checks the public SonarQube Cloud result for the PR number, base and exact head SHA. An error, invalid response or timeout fails the job. A passing result requests human review. The job has read-only repository access and cannot merge or enforce branch protection.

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

1. **Scan** runs the selected pipelines. A separate verifier parses the source CSV and compares each decoded output.
2. **Scout** uses an Omega agent to diagnose the aggregate symptoms. **Tirion** receives the diagnosis and schema requirements in an empty temporary workspace. It proposes a four-field JSON policy. An allowlist rejects extra fields and unsafe mappings.
3. **Verify** applies the proposed policy to the original source, writes a separate all-text control, decodes each result and checks ID uniqueness, exact text, row counts, cell types and money against source cents.
4. **Sweep** generates 512 fresh synthetic orders per seed and tests baseline and repaired exports. Cases include 16–20 digit identifiers, refunds, upper-bound amounts, padded ZIPs, multiline text, whitespace and Unicode. Each batch advances one durable cursor after every selected pipeline finishes. Orders are counted once per batch. ID losses are summed across pipelines and broken out in the report. A repaired discrepancy halts the sweep. The hourly reviewer sees aggregate counts only. It can request investigation or recommend continuing. A missing, malformed or contradictory response is recorded as UNCONFIRMED with a reason. Raw model responses and errors stay out of the hourly log. These checks are advisory. The measured repair checks stop the sweep on a discrepancy.
5. **Reviewer** chooses a follow-up action after the sweep. The program checks it against the measured facts. A mismatch at final review, unavailable final reviewer, failed data check or failed configured gate blocks the result. A clean run still needs human approval. RoundTrip never merges code or overwrites the source.

[Workflow](src/workflow.mjs) uses the Future AGI Omega AgentWorkflowRunner. [Live agents](src/agents.mjs) use Fireworks Nexus Auto as the model provider. Install and configure Tirion for the Fireworks profile and provide `FIREWORKS_API_KEY` via the process environment. With an authenticated Nexus CLI, run the following in a private shell with tracing off.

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

- [Three-pipeline recovery log](evidence/adapters.jsonl) and [results](evidence/adapters.json) record a separate short live test on the adapter branch. After an actual SIGKILL, verification resumed without repeating Scout or Tirion. Each pipeline processed the same 6,144 generated orders across 12 batches with zero remaining discrepancies. Sonar was unchecked for this local test. The earlier long-running ExcelJS workflow and this test are distinct.

- [Recovery log](evidence/recovery.jsonl) and [measured output](evidence/recovery.json) come from a short live run on synthetic data. A SIGKILL after repair was followed by a fresh process. Scan, Scout and repair each started once. The three-second sweep checked 22,528 orders in 44 batches, measured 11,812 lost distinct IDs in the default export and zero repaired discrepancies. The gate was unchecked.
- [Tirion build record](evidence/tirion-build.json) lists successful patch operations by session from Tirion's JSONL stream. Raw prompts, transcripts, credentials and local paths are omitted. Tirion was the primary coding agent for the implementation. Codex coordinated the work, integrated modules, adjusted the checks and report, and performed independent acceptance.
- These are controlled tests on synthetic orders. No merchant data or upstream changes are involved. A local round trip cannot guarantee how every spreadsheet client will display or edit a workbook.

Built for [Night Shift](https://www.wemakedevs.org/hackathons/nightshift). [MIT license](LICENSE).

## Review interruptions

Both reviews log a limited reason code. HTTP 402 means **payment-required**. Check Nexus plan coverage for the entire shift before starting. A 401 or 403 indicates an access problem. RoundTrip makes one extra attempt for temporary network errors, timeouts, rate limits and selected server errors, waiting 1–10 seconds. A longer Retry-After ends the check. An answer that conflicts with the measurements remains unconfirmed. Final review failures still block the export.

For the [December 23 edition](https://xuefeng-zhu.github.io/RoundTrip/1d40d65/), download its [original report](https://xuefeng-zhu.github.io/RoundTrip/1d40d65/report.json). Preview the missing reviews locally with Node 24 and the project dependencies installed.

```sh
node examples/recheck-1d40d65.mjs report.json
```

After Nexus access is restored, adding `--live` spends inference credits and prints a **separate retrospective** for hours 5 and 6 and the ambiguous final review. The command checks the published file digest before sending aggregate summaries, uses the Sonar status recorded during the run, and skips hour 2 because its answer conflicted with the measurements. It never updates the original log, publication or blocked verdict.
