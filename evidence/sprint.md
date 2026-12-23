# From an interrupted review to a repeatable check

[Original Omega → Tirion build](build.md) · [Sprint handoffs](sprint.jsonl) · [Pull requests](https://github.com/Xuefeng-Zhu/RoundTrip/pulls?q=is%3Apr+head%3Afeat%2Fjudge-sprint) · [Main branch rules](https://github.com/Xuefeng-Zhu/RoundTrip/rules?ref=refs%2Fheads%2Fmain)

The [overnight run](night-1d40d65/) used revision [1d40d65](https://github.com/Xuefeng-Zhu/RoundTrip/commit/1d40d65). Its hold stands. A separate [Opus recheck](night-1d40d65/recheck.json) evaluated the saved summaries. The new fallback is for future live runs.

## What happened during the follow-up

A local build harness used the project's [Omega workflow](../src/workflow.mjs). Each of the first three assignments started from a separate export of [e1c7363](https://github.com/Xuefeng-Zhu/RoundTrip/commit/e1c7363). The scope step hashed the task and snapshotted the modules. The worker received that task, and Omega ran Node's syntax check on each changed module. The [log](sprint.jsonl) selects the handoff, worker result, checked hashes and completion events. Hashes refer to pre-integration worker output. Raw transcripts and local paths stay private.

| Task | Omega worker | Outcome |
| --- | --- | --- |
| Mid-sweep recovery | Tirion via Fireworks | Stopped before inference because the credential was unavailable. No edit. |
| Same recovery task | Kiro CLI, Claude Opus 5.5 | [Judge command](../examples/judge.mjs) |
| Overnight archives | Kiro CLI, Claude Opus 5.5 | [Three-run verifier](../examples/verify-night.mjs) |
| Review interruptions | Kiro CLI, Claude Opus 5.5 | [Opt-in secondary review](../src/review.mjs) and [offline tests](../test/fallback.test.mjs) |

The supervisor explicitly reassigned the first task. Matching prompt digests connect its two attempts. Codex integrated the edits, shortened the demonstration sweep, pinned the backup model on resume, packaged the newspaper and its assets, and handled acceptance, documentation, CI and release. The team claims the **Better** collaboration tier. Tirion did not write every change.

## The gate caught three problems

[PR #4](https://github.com/Xuefeng-Zhu/RoundTrip/pull/4) passed acceptance on [183204a](https://github.com/Xuefeng-Zhu/RoundTrip/commit/183204a), but [Omega blocked the merge](https://github.com/Xuefeng-Zhu/RoundTrip/actions/runs/51247400050/job/158298239152) after Sonar returned ERROR for that exact head. A local Omega check confirmed the same blocked verdict before handing the three findings to Kiro Opus 5.5 in an export of that commit. The worker removed temporary directory forwarding, changed license line trimming and added a generic print font. Codex updated the HTML digest for the single CSS change and gave the skipped push job a distinct name. The Sonar quality gate stayed unchanged.

## Merge checks

[GitHub Actions](../.github/workflows/checks.yml) runs acceptance and a separate [Omega Sonar check](../src/pr-gate.mjs). Omega matches the PR, base branch and exact head SHA before asking for human review. A missing, stale or failed analysis cannot authorize a merge. The main branch ruleset requires the two PR checks and SonarCloud Code Analysis. It requires a pull request and allows a solo maintainer to merge once checks pass. No automatic merge or export is performed.

## Reproduce the evidence

- Run `npm run morning:latest` on Node 24. The verifier scans each compressed event log. The [publisher](../examples/latest.mjs) checks the recheck's source digests, applies the editorial template to the original report, embeds the illustration and licensed fonts, adds the supplement, then compares the resulting HTML hash to the published issue. Open `runs/latest/index.html`.
- Run `npm ci --ignore-scripts` and `npm run judge`. Check the printed run ID, cursor, seeds and artifact paths. The worker uses offline responses and real ExcelJS transformations. Its cursor is saved just before a batch event. A kill in that interval can leave one committed batch without a log line. The judge checks that the resumed seeds start at the persisted cursor.
- Run `node --test test/review.test.mjs test/fallback.test.mjs` for offline failure and disagreement cases. No cloud credentials are needed for these tests.
