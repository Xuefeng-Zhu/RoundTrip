# Local Omega → Tirion development

Use this command for each change on a **trusted, clean feature branch** at the repository root. Requires Node 24, Git, installed project dependencies, and Tirion on PATH already signed in with ChatGPT. Export your existing project-specific `TIRION_HOME` as an absolute path before running so the worker uses that signed-in CLI home, not the default. The worker inherits only `TIRION_HOME`, `HOME`, `USER`, `PATH`, `LANG`, `TMPDIR`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME` and `XDG_STATE_HOME`, not API key variables. Build is pinned to the `chatgpt` profile and `gpt-6.3-astra`. Use a normal POSIX checkout with `origin` pointing to `Xuefeng-Zhu/RoundTrip` on GitHub (HTTPS or `git@github.com:`). Never run on unreviewed fork code or in automation.

```sh
umask 077
review=$(mktemp -d)
printf '%s\n' 'Document how to reproduce the comparison locally.' |
  npm run --silent develop -- README.md >"$review/change.patch" 2>"$review/receipt.json"
```

Use `--silent` to keep npm banners out of stdout. Keep all output outside the checkout. Supply a nonempty UTF-8 task on stdin (up to 16 KiB) and 1–20 exact paths, not globs or directories. New files are supported. The source allowlist is `README.md`, `package.json` and simple ASCII names under `src/`, `examples/`, `test/` ending in `.mjs`, `.js`, `.py`, `.html`, `.css` or `.md` (optional `.test` infix). Sensitive names and output/data directories are excluded. No deletes, renames, symlinks or binary files.

Read the receipt and inspect **every** patch hunk as untrusted text. Only after approval, on the same clean revision:

```sh
git apply --check "$review/change.patch"
git apply "$review/change.patch"
```

Review again before running tests or any changed scripts. Nothing applies, commits, pushes or merges automatically. This is a developer convention, not a server-side enforcement mechanism.

## Repair an existing PR

```sh
npm run --silent develop -- --repair 7 src/review.mjs test/review.test.mjs >"$review/repair.patch" 2>"$review/repair.json"
```

Replace `7` and paths with the actual PR number and authorized files. No task input. Existing `reviewPullRequest` checks the fixed SonarCloud project, exact PR, `main` base and local HEAD. `OK` requests human review without a worker. Only `ERROR` permits a public unresolved issue search, bracketed by two matching gate decisions (one attempt each). The issues endpoint is PR-scoped, not an atomic SHA-pinned snapshot. Only validated in-scope file names, recognized rule IDs and line numbers enter the task. Missing, incomplete paginated, unsupported or out-of-scope findings block delegation. No fallback to issue prose, links or generic repairs.

**One repair attempt per PR and HEAD is intentional.** Immediately before delegation the wrapper exclusively creates `roundtrip-repairs/<PR>-<SHA>` under the checkout metadata returned by `git rev-parse --absolute-git-dir`. Alternatively, set `ROUNDTRIP_REPAIR_DIR` before first use to an existing, user-owned private directory (0700) outside the worktree, not your home directory itself. Use a canonical absolute path without symlinks (`pwd -P`); keep it fixed. The guard directory is private and claim files are created with mode 0600. This is local to the checkout or selected directory, not a distributed lock.

Failure, timeout or interruption consumes the claim once created. Do not delete it or switch directories to retry. A generic `blocked` receipt has no usable patch; check its fixed `phase` (for example `repair_claim` or `worker`) without exposing diagnostics. **Even a successful repair patch exits 1** with `blocked_new_head_and_gate_required`. Review any patch, finish remediation manually, test, and submit the actual fix as a new PR head. Only run repair again against that new clean head with matching gate results. Require fresh passing checks and human review before merge. Existing CI checks are unchanged.

## Boundaries and evidence

Omega `runCrew` invokes one `tirion_build` tool. The worker receives a private temporary tree of selected Git blobs, not a checkout. Tirion uses `--mode build --build-provider-profile chatgpt --build-base-model gpt-6.3-astra --access workspace --shell-sandbox required --prompt-permission-mode fail-on-ask --no-subagents --ephemeral --no-memory-auto-save --timeout 600 --format jsonl --prompt -` with repeated `--allow-tool` for `apply_patch`, `write_file`, `read_slice`, `grep`, `glob`, `list_dir`, `definition_search`. No shell tool or generated-code execution. The CLI 0.6.0.998 JSONL contract requires `stream_header.data` with provider `openai_codex`, model `gpt-6.3-astra`, `effective_configuration.provider_profile` set to `chatgpt`, permission mode `fail-on-ask` and session mode `build`. All calls must be allowlisted, correlated and successful, with at least one edit. The last record must be `run_outcome` with `data.outcome.status` equal to `completed`. A separate 615-second process timeout, nonzero exit, malformed stream, absent correlated successful edit, unchanged tree or unauthorized file change prevents patch output. Only verified text is copied for `git diff --no-index`.

Trust the local machine, Git, installed dependencies, CLI, configured account and committed source. Branch/origin and common CI variable checks cannot prove trust. Name filtering cannot detect credentials embedded in ordinary source; never include sensitive content in the branch or task. Selected source and prompt can reach the configured provider. This is not a VM or a guarantee about provider retention. Temporary files are removed on normal exit; abrupt process death may leave private scratch. The wrapper discards worker diagnostics and JSONL; receipts report UTC times, revision, SHA-256 digests, header provider/model, edit counts and outcome when available, not prompts or transcripts.

Offline verification: `node --test test/develop.test.mjs`. Injected Git metadata, Omega, Sonar and Tirion fixtures exercise orchestration and failure paths; a real Git apply checks a disposable patch including a new file. The stream and flags are tested with fixtures, not a live CLI. No live model, account, Sonar request, real PR, integrated Omega execution or release is claimed.
