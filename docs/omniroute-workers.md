# Supervised OmniRoute workers

Codex App owns investigation, plans, review, and independent acceptance. Use one writer per project directory. These are local Codex CLI profiles, not Pi workers.

## Commands

```powershell
codex --no-daemon -p backend-coder exec --skip-git-repo-check -C <repo-root> "Implement the bounded backend slice in the absolute plan path provided by the parent. Do not spawn workers. Return changed files, check commands, exit codes, and limits."
codex --no-daemon -p frontend-coder exec --skip-git-repo-check -C <repo-root> "Implement the bounded frontend slice in the absolute plan path provided by the parent. Do not spawn workers. Return changed files, check commands, exit codes, and limits."
```

Replace the example task with the exact plan path and scoped slice. `--skip-git-repo-check` is helpful when running in a checkout without Git metadata. Do not put credentials in commands, prompts, or reports. Save baselines of allowed files before edits.

## Worker-only configuration

- Profiles: `~/.codex/backend-coder.config.toml` and `~/.codex/frontend-coder.config.toml`.
- Both use `http://127.0.0.1:20130/v1`, Responses API, their existing bearer credentials, and their existing named OmniRoute combos/fallback chains.
- Alias metadata lives in `~/.codex/omniroute-worker-models.json`; it contains no credentials. Both aliases use a conservative 128,000-token context budget. Refresh the copied base metadata after a material Codex CLI/model-catalog upgrade; do not replace alias names with upstream model names.
- Default reasoning effort is low for bounded implementation. The parent can choose a higher effort for a genuinely complex slice.
- Desktop plugins, browser/computer tools, inherited node_repl, analytics, memory injection, and background memory generation are disabled only for these workers. Background memory models previously attempted direct model IDs that the worker API key correctly rejected with 403.
- Preserve the existing approval and sandbox policies. Main Codex App provider/auth and OmniRoute combos/key permissions are unchanged.

Configuration keys follow the [official Codex configuration reference](https://developers.openai.com/codex/config-reference/). Profiles are separate files in this installed CLI version; `codex --help` documents their loading behavior.

## Validation

Backend tests normally require compiled output:

```powershell
node node_modules/typescript/bin/tsc -p tsconfig.tests.json
Set-Content -LiteralPath .test-build/package.json -Value '{"type":"commonjs"}'
node --test tests/omniroute-client.test.cjs
```

After a production Electron build, the authentication tests also support selecting `../dist-electron` via `ANCA_TEST_BUILD_DIR` for the current test process. Do not assume `.test-build` exists or let concurrent workers share mutable test/build output.

The Windows workspace-write sandbox currently cannot start Electron GPU subprocesses: `STATUS_DLL_NOT_FOUND` / `-1073741515`. The same isolated Electron fixtures pass in the parent host environment. Workers should implement code/tests and run Node syntax/TypeScript checks; the parent must independently run Electron acceptance. Do not disable Chromium sandboxing or hardware acceleration to hide this limitation.

For UTF-8 edits on Windows, use the provided patch tool when available or Node/PowerShell file APIs. Repeated shell quoting repairs to an apply_patch executable waste time and can corrupt patches.

## Acceptance recorded on 2026-10-29

- Backend worker ran authentication tests: exit 0, 4/4 passed.
- Frontend worker edited the performance fixture, saved its baseline, and ran `node --check`: exit 0.
- Parent inspected the frontend diff and independently ran performance, dropdown, and failure-overlay Electron fixtures: exit 0, 3/3 passed. Deduplication and pending-flush cleanup assertions passed.
- A subsequent frontend run with `--strict-config` completed its syntax check with exit 0.

These are local checks, not a long-running reliability guarantee. Recheck a representative bounded slice after changing CLI versions, providers, or combos.
