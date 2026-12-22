# Order export review · 22 December 2026

[Printable morning report](morning.pdf) · [Run configuration](run.json) · [Original report](report.json) · [Full event stream](events.jsonl.gz)

The live run `run-mxyffiu4-dd5a906e` started at 08:13:15 UTC and finished at 14:23:24 UTC. The sweep ran from 08:13:22 through 14:23:22 UTC on [9f4edb5](https://github.com/Xuefeng-Zhu/RoundTrip/commit/9f4edb5dd3ebde3a9914fc3be85e0d8e1e257f85). The [main analysis](https://sonarcloud.io/api/qualitygates/project_status?analysisId=8c7d12db-66b1-4ffd-8331-f1fab14287ec) returned OK for that revision.

The PNG and PDF use the current morning report renderer on the archived JSON. The run predates this layout and the new PR check. The three original files are preserved here, with the event log compressed for distribution.

## What the numbers mean

The initial 12-order sample is separate from the sweep. Rows 2 and 3 in the CSV contain distinct IDs ending in 678 and 679. Both exports that coerce the IDs to numbers read them back ending in 680. Reading from the original source as text restores both IDs. Reading every field as text also turns all 12 numeric amounts into strings in each pipeline, so the policy keeps amounts numeric.

Across 31,995 batches of 512 orders, the three adapters consumed the same inputs. Count the orders once. A baseline finding records a mismatch. A single order may have several. Lost IDs count the reduction in distinct IDs per batch, summed within each pipeline.

| Pipeline | Baseline findings | Lost IDs | Remaining after repair |
| --- | ---: | ---: | ---: |
| ExcelJS | 44,081,475 | 8,588,357 | 0 |
| JavaScript JSON | 24,969,797 | 8,588,357 | 0 |
| Pandas | 17,746,558 | 0 | 0 |

The sixth hourly review saw 16,105,472 orders. Another 275,968 ran before the sweep ended. All six reviews returned `CONTINUE`. The final action was `INSPECT_POLICY`, with verdict `needs_review`. The person responsible for the data must decide whether to treat literal note values as missing.

## Reproduce the checks

Run `npm run morning` from the repository root with Node.js 24. [The verifier](../../examples/verify-night.mjs) compares the six archived file digests with fixed values, replays workflow events and cumulative batch counts, then checks the controls, hourly snapshots and final decision against the two reports. It checks local consistency. It cannot independently authenticate the machine, reproduce inference or rerun the overnight workload.

The uncompressed log contains 11,418,570 bytes. Its SHA-256 is `e062cdb748995c817031740d761419f9d5ec5e9a9fc3efff36778c44f700e8c4`.

The process interruption shown in the demo uses a separate short test. The archived six-hour run was uninterrupted.
