# Morning report · December 22, 2026 UTC

**Decision**  Review the column policy before adopting it. Keep order IDs, ZIP codes and notes as text. Keep amounts numeric. The workflow changed no source data.

**What broke**  The first two order IDs end in 678 and 679. ExcelJS and a JavaScript JSON round trip collapsed them into the same number. Pandas preserved those IDs but turned `00501` into `501` and interpreted some notes as missing. In the 12-order sample, forcing every column to text failed all 12 amount checks in each pipeline. With the proposed policy, all 12 IDs stayed distinct and amounts still summed to 4,495.99.

**What held up**  From 00:16:40 to 06:26:40 UTC, each pipeline processed the same 35,088 batches of 512 generated orders. There were 17,965,056 orders in total. One order can have several findings.

| Pipeline | Baseline findings | Distinct IDs lost in baseline | Repaired discrepancies |
| --- | ---: | ---: | ---: |
| ExcelJS | 48,342,894 | 9,418,606 | 0 |
| JavaScript JSON | 27,383,662 | 9,418,606 | 0 |
| Pandas | 19,462,144 | 0 | 0 |

**What needs attention**  All six hourly checks returned `UNCONFIRMED`. The logs have no raw model replies, so the individual causes are unknown. Replaying the first snapshot with the old prompt produced `CHECK_SONAR`, a final-review action. The updated code separates hourly and final instructions. That change is outside this archived run. Each snapshot agrees with the raw batch counts. The final reviewer returned `INSPECT_POLICY`, leaving the verdict at `needs_review`.

## Verify the run

Run `node examples/verify-night.mjs evidence/night-79fda4e` at the repository root. The verifier recomputes counts from the [full event stream](events.jsonl.gz) and checks them against the [run settings](run.json) and [report](report.json). The SHA-256 of the decompressed JSONL is `5d73d0a64d58a5e026cdcdba6d0f54b6c051c9909888b0f10005f0f6a9e53c69`.

- Run `run-mxxyegzz-024f5bab` used [revision 79fda4e](https://github.com/Xuefeng-Zhu/RoundTrip/commit/79fda4eb36a863c04138af55a5ccdad426b3b6c7).
- [GitHub Actions](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/50978663242) passed. [Sonar analysis cb251d3a](https://sonarcloud.io/api/qualitygates/project_status?analysisId=cb251d3a-293a-4b08-8928-32c2dce088e0) returned OK for this revision. This checks the source code. The workflow verifies exported data separately.
- The [process interruption and recovery test](../adapters.jsonl) used a separate short run. This overnight run had no restarts.
