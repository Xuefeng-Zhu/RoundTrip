# RoundTrip

Two different orders arrive in the same spreadsheet with the same ID. RoundTrip reproduces the collision, proposes a column policy, writes an actual workbook, then reopens it to check every row against the original CSV.

| From the CSV | ExcelJS default import | Repaired XLSX |
| --- | --- | --- |
| `123456789012345678` | `123456789012345680` | `123456789012345678` |
| `123456789012345679` | `123456789012345680` | `123456789012345679` |

The sample has **12 orders, 2 distinct IDs after default conversion, 12 after repair**. Storing every field as text also preserves IDs, but breaks numeric aggregation. The verifier rejects all 12 text amounts. The repaired cells sum to 4,495.99.

## Try it locally

Use Node.js 24 on macOS or Linux. The demo uses deterministic suggestions, the real Omega workflow, ExcelJS and a synthetic order file. It requires no model account.

```sh
npm ci --ignore-scripts
npm test
npm run demo
```

Open **runs/demo/report.html** locally. Switch between Before and After, compare the negative control, filter findings by field or download the run JSON. The directory contains the original CSV, three workbooks, a proposed policy, checkpoints and a timestamped event log. Compare the artifacts with `manifest.json`.

For another file, use a new output directory.

```sh
node src/cli.mjs demo --input orders.csv --out runs/orders
```

The exact header is `order_id,zip,amount,note` in that order. Use UTF-8, unique string IDs, text ZIP codes, plain signed amounts with at most 12 integer digits and two fractional digits, and CSV quoting for notes. Currency symbols, exponents, negative zero and ambiguous decimal formats are rejected. Workbooks are built in memory. Use small, non-sensitive inputs. The input, reports and checkpoint state contain row data.

## What runs overnight

1. **Scan** runs ExcelJS 4.4.0's default CSV reader and writes an XLSX. A separate verifier parses the source CSV and reads the workbook back.
2. **Scout** uses an Omega agent to diagnose the aggregate symptoms. **Tirion** receives the diagnosis and schema requirements in an empty temporary workspace. It proposes a four-field JSON policy. An allowlist rejects extra fields and unsafe mappings.
3. **Verify** applies the proposed policy to the original source, writes a separate all-text control, reopens both and checks ID uniqueness, exact text, row counts, cell types and money against source cents.
4. **Sweep** generates 512 fresh synthetic orders per seed and tests baseline and repaired exports. Cases include 16–20 digit identifiers, refunds, upper-bound amounts, padded ZIPs, multiline text, whitespace and Unicode. Each batch advances a durable cursor. A repaired discrepancy halts the sweep. Hourly model checks receive aggregates only.
5. **Reviewer** chooses a follow-up action after the sweep. The program checks it against the measured facts. A mismatch, unavailable reviewer, failed data check or failed configured gate blocks the result. A clean run still needs human approval. RoundTrip never merges code or overwrites the source.

[Workflow](src/workflow.mjs) uses the Future AGI Omega AgentWorkflowRunner. [Live agents](src/agents.mjs) use Fireworks Nexus Auto as the model provider. Install and configure Tirion for the Fireworks profile and provide `FIREWORKS_API_KEY` via the process environment. With an authenticated Nexus CLI, run the following in a private shell with tracing off.

```sh
export FIREWORKS_API_KEY="$(nexus key export)"
export TIRION_BUILD_PROVIDER_PROFILE=fireworks
export TIRION_BUILD_BASE_MODEL=auto
node src/cli.mjs shift --minutes 0.05 --live --out runs/smoke
npm run shift
```

The last command runs a 370-minute sweep in `runs/night`. Live runs consume inference credits. The sweep always uses generated data, even if the initial sample comes from `--input`. Timing uses elapsed process time across saved batches. The log records wall-clock timestamps. A short test provides no evidence of six hours of operation.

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

- [Recovery log](evidence/recovery.jsonl) and [measured output](evidence/recovery.json) come from a short live run on synthetic data. A SIGKILL after repair was followed by a fresh process. Scan, Scout and repair each started once. The three-second sweep checked 22,528 orders in 44 batches, measured 11,812 lost distinct IDs in the default export and zero repaired discrepancies. The gate was unchecked.
- [Tirion build record](evidence/tirion-build.json) lists successful patch operations by session from Tirion's JSONL stream. Raw prompts, transcripts, credentials and local paths are omitted. Tirion was the primary coding agent for the implementation. Codex coordinated the work, integrated modules, adjusted the checks and report, and performed independent acceptance.
- These are controlled ExcelJS tests on synthetic orders. No merchant data or upstream changes are involved. A local round trip cannot guarantee how every spreadsheet client will display or edit a workbook.

Built for [Night Shift](https://www.wemakedevs.org/hackathons/nightshift). [MIT license](LICENSE).
