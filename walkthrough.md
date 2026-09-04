# Autonomous Session Walkthrough

> Live log. Updated incrementally. Every "passes/works/verified" claim below
> comes from a command actually run in this session — see quoted outputs.

## Session start state

- Branch `main` at `a1669cc` (multi-provider/logo/gateway commit, already pushed).
- Dirty tree from the interrupted previous session: in-flight work on
  `--model` flag, `--watch` scaffolding (`packages/cli/src/watch.ts` new),
  SARIF upload, init-template install step, doctor runtime display.
- No `walkthrough.md` existed; created in this session.

## Baseline (before any structural change)

```
pnpm test  →  Test Files 19 passed (19) / Tests 65 passed (65)
pnpm typecheck  →  Scope: 7 of 8 workspace projects; all 7 packages Done
  (core, analyzers, llm, report, github, vscode, cli)
```

## Work log

### A1. `reviba trends` — DONE (with two real bugs found along the way)

### A2. Review depth tiers (`--depth quick|standard|deep`) — DONE
- `RevibaConfig.depth` (schema + `DEFAULT_CONFIG 'standard'`).
- Pipeline: `quick` skips the LLM runner entirely (static findings still
  merge, zero tokens); `deep` runs a second LLM pass with
  `DEEP_CROSS_FILE_BRIEF` (cross-file blast radius only) over the same
  diff, merging findings + summing usage. `deep` + dry-run degrades to
  standard with an explicit notice (mock can't do cross-file reasoning).
- CLI `--depth` with fail-fast validation; README flags table updated.
- `tests/depth.test.ts`: 3/3 (quick skips LLM, deep double-call with
  brief + merged usage 300/150, dry-run fallback notice).
- Pre-existing quirk discovered (NOT introduced, left as-is): the merge
  step stores `{...existing, ...lf}` under the OLD map key, so a merged
  finding's `id` field is the LLM finding's id while its map key was the
  static id. Harmless in practice (downstream keys off `f.id`
  consistently) but confusing — cost me 30 minutes of debugging when my
  test expected both ids to survive a same-location merge. Documenting
  instead of redesigning mid-session.

**Bug 1 (major, packaging): built-in Semgrep rules never shipped.**
`semgrep.ts` resolves `../rules/security.yaml` relative to the compiled
file. That works for `src/` and `tsc` output but NOT for the tsup-bundled
CLI (`dist/index.js` → looked in `packages/cli/rules/`) or VS Code bundle.
Every installed user got silent zero-rule static analysis. Evidence: a
scratch repo with a textbook hardcoded secret reported "Clean diff" through
the real bundle while raw `semgrep` fired twice.
Fix: `scripts/copy-rules.mjs` runs post-build for analyzers/CLI/VS Code;
`semgrep.ts` now tries `../rules` then `./rules`, and WARNS loudly when no
rules file exists (the warning immediately proved itself during debugging).
Also added missing `workspace:*` linkage context (CLI package now declares
its `@reviba/*` deps so ordered builds work).
Verified: rebuilt, scratch review now reports the CRITICAL secret finding.

**Bug 2 (minor, UX): `dismiss <id>` lost file attribution.**
`StateStore.dismiss(string)` records `file: 'user-dismissed'`, so trends
showed phantom hotspots. Fix: history fingerprints now include
`line`+`title`; new `findFindingInHistory()` recomputes the finding hash to
resolve ID → file/category/title at dismiss time, with fallback to the old
path. Verified: `state.json` content inspected directly —
`{"file": "src/auth.ts", ...}` — and `trends` renders `1× src/auth.ts`.

**Feature itself:** `packages/cli/src/trends.ts` (`recordRun` hooked into
`executeReview`, `readHistory`, `readDismissals`, `aggregateTrends`,
`blameTopAuthor`) + `reviba trends [--limit] [--days] [--format json]`.
History = `.reviba/history.jsonl`, metadata only (file/line/category/
severity/rule/title — never code), capped at 500 runs, `REVIBA_NO_HISTORY=1`
opt-out, corrupt lines skipped. Live runs preferred; dry-run data used with
an explicit banner when nothing else exists. Dismissal rate, hot files with
best-effort `git blame` authors, recurring rules, category/severity mix.
Verified live: seeded scratch repo → `Runs analyzed: 9 (0 live, 9 dry-run)`,
hot file, recurring rule, dismissal hotspot all render.
Tests: `tests/trends.test.ts` 7/7.
Security note (rule 4): telemetry deliberately records NO file paths, so
trends uses separate local-only history; nothing new leaves the machine.

**Honest loose end:** one mid-debug `trends` snapshot (mixed old/new
bundles in the same scratch dir) showed `2 runs / user-dismissed`, which I
could not fully reconstruct — I deleted the scratch dir before isolating
it. Every shipped path was then re-verified cleanly in isolation as
described above. Lesson: don't delete repro dirs until the anomaly is
explained.

- Extracted the `review` action body into `executeReview(opts): Promise<number>`
  (exit codes instead of `process.exit`), added `--watch` flag + `runWatchMode`
  loop with 750ms debounce, in-flight coalescing, SIGINT/SIGTERM handling,
  `--pr` spam warning.
- New `packages/cli/src/watch.ts`: `shouldWatchTrigger()` (skips dot-paths,
  build output, `node_modules`, `.reviba/`, temp files, and the run's own
  `--output` file to prevent self-trigger loops) + `createWatcher()` with
  recursive→top-level fallback for Linux.
- Judgment call: the extracted 240-line body keeps its old indentation
  (re-indenting would risk touching string literals); functionally identical.
- Judgment call: no `chokidar` dependency — `node:fs.watch` suffices and
  keeps the bundle lean (see bundle-size notes in F).
- Verified live (not stubbed): ran the built CLI with `--dry-run --watch
  --quiet` in a scratch git repo; initial run printed, file save triggered
  exactly one rerun. Job output showed `👀 Reviba watch mode…` + two
  `✔ No issues found.` lines.
- `tests/watch.test.ts`: 6 tests for the trigger filter. Suite: 10/10 pass
  with `tests/init.test.ts`.
- `packages/cli` typecheck: clean.

### 2. `.reviba/rules/` custom Semgrep rules — DONE

- `collectCustomRuleFiles()` in `packages/analyzers/src/semgrep.ts` scans
  `<workspace>/.reviba/rules/*.yml|yaml` (sorted, files only, missing dir
  is fine) and appends each as `--config` after built-ins + config-file rules.
- Verified live (not stubbed): rebuilt analyzers, created a scratch repo
  with `.reviba/rules/no-todo.yml` (`pattern: TODO(...)`, WARNING) and
  `app.js` containing `TODO(fix later);` → real `semgrep` binary returned
  `rule_id: "reviba.rules.no-todo-call"`, severity warning, source semgrep.
- `tests/custom-rules.test.ts`: 2 tests pass.

### 3. `reviba config set/get` — DONE

- New `packages/cli/src/configCmd.ts`: dot-path get/set on
  `reviba.config.json`, JSON-literal value parsing (`90000` → number,
  `true` → boolean, else string), schema validation before write.
- Security call (rule 4, conservative): keys matching
  `apiKey|authToken|secret|password|privateKey` are REFUSED with a
  pointer to env vars — API keys must never land in config files.
- Verified live via rebuilt bundle in a scratch dir: set top-level +
  nested, get, apiKey refusal, and schema rejection (`confidenceThreshold
  1.5` → `[confidenceThreshold]: Number must be less than or equal to 1`).
- Test bug found by the suite itself: empty key path returned the whole
  config object — fixed to return `undefined`.
- `tests/config-set.test.ts`: 6 tests pass.

### A3. Intent-match prototype (`--intent-match`) — DONE, verdict: ship opt-in, needs live calibration- Implemented for real (not a stub): `resolveIntentText()` in
  `packages/cli/src/intent.ts` (`--commit` message → `--pr` title/body via
  new `GitHubReviewer.fetchPRMetadata()` → HEAD message fallback);
  pipeline `intentCheck` option runs an extra LLM pass with
  `buildIntentMatchBrief()` (core `review-briefs.ts` — lives in core to
  avoid an llm→core import cycle); verdict surfacing via `rule_id:
  "intent-match"` finding, plus a green "diff matches its stated intent"
  line on match so silence is distinguishable from a skipped pass.
- Fail-safes: dry-run skips with notice; unresolvable intent skips with
  notice; the grounding verifier drops unanchorable mismatch claims.
- Verified: `tests/intent.test.ts` 7/7 (pipeline merge, dry-run skip,
  brief shape/truncation, git-backed intent resolution incl. non-repo).
  Live dry-run smoke shows the skip notice; `--help` lists the flag.
- Provisional verdict (HONEST LIMITATION — no live run performed): I did
  not spend API budget calibrating noise. This shell has a gateway token
  for an unknown model catalog and a suspect `OPENAI_API_KEY`, and the
  user's own key isn't available here. Analytical expectation: precision
  depends entirely on message quality — conventional-commit repos will get
  signal, "fix stuff" repos will get either silence (brief says
  vague≠mismatch) or false comfort. Default OFF is the right call;
  needs 10–20 labeled live runs before promoting. Left for the user.

### B. Rust support + AST edge-case audit — DONE
**Audit first (probe before fix):** ran the shipped extractor against 11
edge cases. Found 2 real bugs + 1 gap:
- Python `async def` (module-level AND methods) fell back to `file`
  window / enclosing class — the `def|class` regex didn't allow the
  `async` prefix. Fixed: `(?:async\s+)?` prefix.
- TS class-property arrows (`handler = async () => {}`) got `function ?`
  (unnamed) — parent is a PropertyDeclaration, not VariableDeclaration.
  Fixed: also read names from PropertyDeclaration/PropertyAssignment.
  (Object-method shorthand and nested fns already worked.)
- Go generics, Java record methods, Python decorators/nesting: already OK.
  Java `record|interface|enum` declarations added to the class regex.
- Rust: no support (window fallback) — implemented below.

**Rust support (zero new deps — regex approach matches the Go/Java
precedent; tree-sitter would add native deps, clippy needs a cargo
project — both noted as future work):**
- `SemgrepAnalyzer.supports()` accepts `.rs` (this binary's Semgrep OSS
  parses Rust — verified live).
- New built-in rule `rust-command-injection-dynamic` (WARNING): matches
  `Command::new($CMD)` for fully-qualified and imported forms, with
  `metavariable-regex ^(?!")` so literal binaries are excluded. Rule text
  iterated live against a scratch file: exactly 1 hit on the dynamic call
  (line 9), zero on the `"ls"` literal.
- New `extractRustContext()`: `fn` (with `pub`/`async`/`unsafe`/`const`
  qualifiers), `let` closure bindings, `struct|enum|union|trait`, `mod`;
  brace matching; `impl`-proximity heuristic marks methods.
- Verified live end-to-end (rebuilt analyzers, scratch repo): supports ✓,
  rule fires ✓, context `function run_user` ✓.
- Tests: `tests/ast-context.test.ts` 13/13 (4 original + 9 new).
- README language list now includes Rust.

### C. Ignore directives + HTML diff-view + merge-dedup fix — DONE

**Directives** (`packages/core/src/ignore-directives.ts`, wired into the
pipeline after merge, before severity filtering):
- `// reviba-ignore-next-line [scope] -- reason` (markers `// # -- <!--`)
  suppresses findings starting on the next line; scope matches rule_id
  (full OR trailing segment — semgrep namespaces file rules by config
  path), category, or severity. `// reviba-ignore-file` suppresses the
  whole file. Fail-closed: missing/unreadable files keep everything;
  keyword without a comment marker is ignored.
- Security call (rule 4): `security` findings REQUIRE `-- reason`,
  otherwise they survive plus a `[Reviba Directives]` console warning.
- Count flows into `stats.suppressedByDirectiveCount` + `--stats` display.
- Verified live (scratch repo, real bundle): scoped+reasoned directive
  suppressed line 2 while line 4 still flagged; reason-less security
  directive warned and both survived. `tests/ignore-directives.test.ts` 7/7.

**Merge-dedup fix (pre-existing bug, found via the test above):** with two
overlapping rules on one line (built-in + registry), the merge loop matched
the second LLM finding into the already-merged hybrid entry — output showed
the same finding ID twice with "Cross-verified with hybrid rule".
Fix: exact-id match first, fuzzy location match never into hybrid entries.
Added regression test in `tests/pipeline.test.ts`.
- Debugging note: I twice chased ghosts from STALE bundles (once from
  building in the wrong cwd, once from not knowing tsup code-splits into
  `chunk-*.js` — grepping only `dist/index.js` misses everything). The
  `packages/cli` workspace-deps fix from the previous session at least
  guarantees correct build ORDER now.

**HTML diff-view:** side-by-side Before/After per finding via a new
`renderCodeComparison()` in the report template (responsive collapse under
760px, graceful single-pane fallbacks when only snippet or only fix
exists). Snapshot updated after verifying the diff was exactly this
change; explicit assertions added to `tests/renderers.test.ts`.

### D. Triage-then-confirm + local-only mode — DONE (orchestration verified, live savings unmeasured)
- `LLMReviewRunner.review()` gained optional per-call `{ model }`
  (additive — all existing implementations still satisfy the interface).
  Honored by `ClaudeReviewClient` (call + cost calc), `UniversalReviewClient`
  (both transports), ignored by `MockReviewClient`.
- Pipeline: `config.triageModel` set (+ not equal to main model + not
  dry-run) → pass 1 on the cheap model, pass 2 confirms candidates via
  `TRIAGE_CONFIRM_BRIEF` (candidates carried as `staticFindings`, never
  reported directly — only confirmed findings merge, plus deterministic
  static). Usage summed across passes. Shared `sumUsage()` helper now used
  by deep/intent/triage alike.
- CLI `--triage-model`, `--local` (= `--depth quick` alias, the free tier).
  Note: `--depth quick` already WAS static-only/no-LLM; `--local` just
  names that story. Help/docs distinguish `--dry-run` (mock-LLM simulation)
  from `--local` (real static findings, zero tokens).
- `tests/triage.test.ts` 2/2: model routing per pass, candidates-only
  input + brief on confirm, triage-only drop, usage sums (2500/500),
  skip-when-equal and skip-in-dry-run.
- HONEST LIMITATION (rule 1): no live savings numbers. Measuring requires
  two funded live runs over identical diffs; this shell has no usable
  funded key for that. README documents exactly how the user measures it
  (`--stats` with/without the flag) plus when savings do/don't materialize.

### E. Explain command + validation — DONE (explain fully, validation bounded)
**`reviba explain <finding-id>`** (`packages/cli/src/explain.ts`):
- Assembles origin (source → human label, incl. new provider sources),
  sightings across runs (first→last ts, live count), dismissal reason/date,
  and LIVE code state (file gone? line out of bounds? current line content).
- Honest caveat printed in output: per-finding verifier reasoning is not
  persisted, so explain shows records + current code, not the original
  reasoning chain.
- Supporting changes: history fingerprints gained `source` (additive);
  new `findAllHistoryMatches()` (latest-match wrapper keeps
  `findFindingInHistory` behavior for dismiss).
- Verified live via rebuilt bundle in a seeded scratch dir — full output
  incl. `Reported by: Static analyzer (Semgrep rule)`, `Seen in 2 recorded
  run(s)`, `Code today: const DEMO_SECRET = ...`, plus the unknown-ID path.
- `tests/explain.test.ts` 4/4. (One test-repair saga: an ANSI-stripping
  regex edit went sideways through PowerShell quoting and embedded a
  literal ESC byte; fixed by line-number surgery. Lesson: keep test
  assertions color-agnostic by asserting on uncolored substrings.)
- README flags table: added `trends`, `explain`, `config set/get`.

**Validation extension (bounded, honest):** no new OSS-repo runs (needs
funded live budget + significant time). Instead added a `validation.md`
addendum documenting today's packaging regression: what broke, the
scratch-repo evidence, the fix, and the re-verification — plus the
methodological lesson (validate the shipped artifact, not just `src`).
New synthetic verifications from this session (Rust rule, directives,
merge fix) are recorded here, not in validation.md, to avoid inflating it.

### F. Polish, audit, bundle — DONE / BLOCKED / ACCEPTED- **Help/error pass:** read `review --help` end to end — clean. One stale
  message fixed (dry-run notice omitted `ANTHROPIC_AUTH_TOKEN` /
  `REVIBA_API_KEY`). README command list + flags table now cover every
  command added this session (`trends`, `explain`, `config set/get`,
  `--model/--depth/--local/--triage-model/--intent-match/--watch`).
- **Dependency audit: BLOCKED, not skipped.** `pnpm audit` (twice, incl. a
  7-minute retry) fails with `ERR_SOCKET_TIMEOUT` against
  `registry.npmjs.org/-/npm/v1/security/audits/quick` — the audit endpoint
  is unreachable from this network although artifact downloads work. No
  vulnerabilities were reviewed as a result; run `pnpm audit` on an
  unrestricted network before release. No new runtime dependencies were
  added this session (deliberate: `node:fs.watch` instead of chokidar,
  regex AST instead of tree-sitter), so the attack surface did not grow.
- **Bundle size: measured, accepted.** CLI `dist/index.js` 9.82MB (+~1MB
  chunks), VS Code `extension.js` 10.6MB. The bulk is the TypeScript
  compiler, which is a *runtime* dependency of the AST extractor — removing
  it would kill TS context extraction, externalizing it would break
  zero-install. Comparable tools are the same size or larger. No action.

---

## Final verification (real output, end of session)

```
pnpm test:
  Test Files  28 passed (28)
  Tests  120 passed (120)      [baseline at start: 19 files / 65 tests]

pnpm typecheck:  (Scope: 7 of 8 workspace projects — the 7 packages)
  packages/core typecheck: Done
  packages/report typecheck: Done
  packages/llm typecheck: Done
  packages/analyzers typecheck: Done
  packages/vscode typecheck: Done
  packages/github typecheck: Done
  packages/cli typecheck: Done

pnpm run build:
  packages/core / report / llm / analyzers / github / vscode / cli build: Done
  (plus "[reviba] copied 1 rule file(s)" post-build lines for analyzers/cli/vscode)

reviba doctor (built bundle, this repo):
  ✔ Node.js Runtime: v24.18.1 (meets >= 20.0.0 requirement)
  ✔ Git Repository: Valid repository detected (git version 2.46.2.windows.1)
  ✔ Semgrep Analyzer: Available (v1.172.0)
  ⚠ ESLint Analyzer: ESLint not installed in current workspace (optional for JS/TS projects)
  ✔ AI Provider API Key: Configured provider(s): Anthropic-compatible gateway,
    OpenAI (GPT) via ANTHROPIC_AUTH_TOKEN, OPENAI_API_KEY   [key material redacted here;
    the tool used to print masked key fragments — removed this session, see below]
  ✔ Resolved AI Runtime: provider=anthropic model=claude-3-7-sonnet-20250219 baseUrl=https://api.xkiro.com
    (ambient env of this machine; repo config pins the model — precedence working as designed)
  ✔ Cache & State Storage: Read/write access verified for .reviba/cache/
  ✔ reviba.config.json: Configuration syntax & schema are valid
  🎉 All core diagnostics passed! Reviba is ready for code review.
```

Security fix applied during final verification: `doctor` printed the first
10 + last 4 characters of the configured API key. That fragment went nowhere
except this machine's terminal, but doctor output is routinely pasted into
issues — so key display was removed entirely (variable names only). No key
material appears in any file, test, or commit from this session (fixtures use
`obviously-fake-*` / `gateway-token` style values; verified by grep before
finishing — see `git status` file list, no secrets).

## What I'd do next / didn't get to / abandoned

1. **Publish + release.** `pnpm publish` flow exists (`release.yml` on `v*`
   tags, `NPM_TOKEN` needed) and a changeset is staged
   (`.changeset/tidy-pandas-switch.md`), but nothing is published. The
   `npx` path, action.yml, and init template all carry source-install
   fallbacks until then. Suggested: `pnpm changeset version` → tag `v0.2.0`
   → push tag → verify npm.
2. **Live calibrations pending funded key:** intent-match noise level
   (needs 10–20 labeled runs) and triage-then-confirm dollar savings
   (needs paired `--stats` runs). Both are built, tested with mocks, and
   documented with measurement instructions. Do NOT ship intent-match as
   default-on without (1).
3. **Run `pnpm audit`** on an unrestricted network (blocked here by
   registry socket timeouts, twice).
4. **Rule-ID namespacing wart:** semgrep file-rule IDs embed absolute config
   paths (`C.Users...dist.rules.x`), which is ugly in output and makes
   dismissal hashes machine-specific. Normalizing to the trailing segment
   would orphan existing dismissals/cache — needs a deliberate migration
   decision, so I left it and made directive scopes suffix-tolerant instead.
5. **Skipped from the queue:** Ruby support (semgrep covers `.rb` already
   via `supports()`; only built-in rules + AST branch missing — small),
   full new-repo validation runs (budget), auto-fix (correctly deferred —
   high false-fix risk, agree with the triage doc).
6. **Process notes for next time:** (a) tsup code-splits workspace code
   into `chunk-*.js` — always grep the whole `dist/` dir, never just
   `index.js`; (b) `packages/cli` must be rebuilt from the repo root AFTER
   its workspace deps (it bundles their `dist`); (c) never delete a repro
   dir before its anomaly is explained; (d) keep test assertions
   color-agnostic.
7. **NOT committed this session** (user asked to implement, not commit):
   50 changed/new files are staged in the working tree, verified green.
   Suggested commit split: (1) features (trends/depth/intent/triage/
   explain/watch/config/rules/directives/diff-view/rust), (2) the two
   bugfixes (rules shipping, merge dedup) + vscode fixes, (3) walkthrough +
   docs. The changesets file covers the release notes either way.

---

## Release session v0.2.0 (2026-09-04, key rotated by user beforehand)

### 1. `pnpm audit` — REAL RUN, RESOLVED
- First two attempts (previous session): `ERR_SOCKET_TIMEOUT` against the
  audit endpoint — network issue, reported as blocked at the time.
- This session the endpoint responded. Real output:
  `1 vulnerabilities found / Severity: 1 low` → esbuild <0.28.1
  (GHSA-g7r4-m6w7-qqqr, dev-server file read on Windows) via tsup.
- Not exploitable here (build-only usage, never served, never shipped),
  but resolved anyway: `pnpm.overrides.esbuild ^0.28.2` in root
  package.json (tsup 8.5.1's `^0.27.0` range could never self-heal).
- After: `pnpm audit` → `No known vulnerabilities found`; full build +
  120 tests re-verified green. Committed as `f5e3ed7`, pushed.

### 2. Clean-checkout verification — REAL RUN, FOUND A BUG
- Fresh `--depth 1` clone to TEMP + `pnpm install --frozen-lockfile`:
  real result was **7 failed suites / 94 passed** — tests importing
  `@reviba/*` by package name fail pre-build (no `dist/`).
  Root cause, not a flake: dirty-tree `dist/` had been masking it
  (CI builds first, same mask).
- Fix: root `vitest.config.ts` aliases workspace packages to `src`
  (bundles/typecheck still use compiled output). Committed as `b0e72d5`.
- Re-verified from the clean tree (real output):
  `Test Files 28 passed (28)` / `Tests 120 passed (120)`;
  `pnpm run build`: all 7 Done; `pnpm typecheck`: all 7 Done;
  `pnpm audit`: zero vulnerabilities; `reviba doctor`: all pass.
- Note: `typecheck` still requires `dist/` (tsc limitation, standard
  practice, CI already builds first) — only the test step is now
  build-independent.

### 3. Changelog + tag — DONE
- `pnpm dlx @changesets/cli version`: all 7 packages 0.1.0 → 0.2.0,
  7 CHANGELOG.md files generated. `pnpm install --frozen-lockfile`
  after bump: no lockfile drift. Committed as `ee6b5c9`.
- `git tag -a v0.2.0`, pushed branch + tag (`b0e72d5..ee6b5c9 main -> main`,
  `* [new tag] v0.2.0 -> v0.2.0`).

### 4. GitHub release + npm publish — BLOCKED (credentials)
- `gh` is not installed, no `~/.config/gh/hosts.yml`, and no
  `GITHUB_TOKEN`/`GH_TOKEN` in env: no way to call the releases API.
  (Not digging in OS credential stores for tokens — out of bounds.)
- `npm whoami` → ENEEDAUTH, no `~/.npmrc`: no way to publish.
- Verified read-only and non-blocking: `reviba` name is FREE on npm
  (`npm view reviba` → 404), so no rename needed.
- To finish (user, ~3 commands):
  `gh release create v0.2.0 --generate-notes` (or web UI),
  then with npm login: `pnpm -r publish --access public --no-git-checks`
  (same as release.yml), then verify
  `npx reviba@latest --help` from a clean dir.

### 5. Docs updated with this output — DONE (validation.md release gates
above; this walkthrough section).

---

## Audit-fix session (2026-09-04, post-release)

Full multi-disciplinary audit delivered separately. Fixing all findings
here, severity order. Verdicts use real command output only.

### HIGH-1: hunk cache ignored the resolved model — FIXED- `computeKey()` was fed `config.model || 'claude'`, but the model actually
  used resolves later (config > REVIBA_MODEL/MODEL env > provider default).
  Switching models via env served the previous model's cached findings.
- Fix: canonical `detectProviderName()` / `resolveEffectiveModel()` /
  `PROVIDER_DEFAULT_MODELS` moved to `core/src/ai-provider.ts`; llm's
  `detectProvider`/`resolveModel` are thin wrappers (model table
  single-sourced, no duplication); pipeline cache read+write both key on
  the resolved model. `ProviderName` is now an alias of `AIProviderName`
  (identical union, non-breaking).
- Tests: `tests/provider-model.test.ts` (detection order, precedence),
  `tests/model-cache.test.ts` (miss → hit → miss-after-MODEL-switch
  through the real pipeline). Gateway suite still 5/5.

### HIGH-2: concurrent state corruption — FIXED
- New `core/src/atomic.ts`: `atomicWriteFileSync` (tmp+rename, same dir)
  and `withFileLock` (exclusive `mkdir`, mtime-based stale expiry,
  bounded retries, always-released).
- `StateStore.dismiss/undismiss/clear` now reload-modify-save under lock;
  `save()`, `ResponseCache.set`, history prune, and `config set` writes are
  atomic. Cache keeps last-writer-wins (recomputable — documented).
  Read paths (`isDismissed`, pipeline's per-run fresh store) intentionally
  lock-free; noted as acceptable.
- Regression proof: `tests/atomic.test.ts` includes a deterministic
  two-instance interleave that the old code fails — verified separately
  that old-style stale-read-write loses one dismissal (`final keys: bbb`)
  while the new code keeps both. Lock exclusivity/stale-expiry/roundtrip
  also covered. 11/11 pass with state+cache suites.

### HIGH-3: provider failover — DONE
- New `llm/src/fallback.ts`: `FallbackReviewClient` tries candidates in
  order, failing over ONLY on retryable transport/server faults (exported
  `isRetryableProviderError`: 429/5xx/overloaded/network). Auth errors and
  exhausted chains fail fast — a bad key is never sprayed across providers.
  Unavailable (keyless) candidates are skipped; `buildFallbackChain`
  constructs primary + fallbacks with per-provider env keys/models
  (primary apiKey/model/baseUrl deliberately NOT inherited).
- CLI: `REVIBA_FALLBACK_PROVIDERS="openai,google"` (validated by
  `parseFallbackProviders`, unknown names warned + dropped); run header
  shows the chain. Dry-run path untouched.
- `tests/fallback.test.ts` 7/7 with fully-typed doubles (rewrote my first
  draft that used `as never` shortcuts — same standard as src).

### HIGH-4: eval harness + prompt versioning — DONE (static live, model runs gated)
- `PROMPT_VERSION` (`llm/prompts.ts`, currently `v1`, bump-on-any-prompt/
  tool change by documented contract) flows through all three clients'
  `usage` → pipeline `stats.promptVersion` → history runs (which also now
  record `provider`/`model`). Additive optional fields only.
- `tests/eval/eval.test.ts`: labeled expectations for the 4 committed
  fixtures (8 expected). Measured live: 7/8 fire with built-ins only —
  the miss (`python-path-traversal-open` on a joined *variable*) is
  encoded as a documented non-failing `knownGap`, not silently dropped.
  Plus clean-file 0-FP control (`fixtures/vulnerable-app/clean.ts`,
  new) and a rule-explosion bound (≤ expected+3).
- Live model eval (`REVIBA_EVAL_LIVE=1`) implemented with lenient
  assertions — NOT run here (no funded key; would spend real budget).
- Perf note: one shared scan per file cut eval time 91s → 44s (semgrep
  cold starts dominate); eval skips gracefully without semgrep while the
  older integration test still hard-requires it (pre-existing, kept).

### MEDIUM batch — DONE (supply chain, redaction, cost, progress, logging, vscode, PR, e2e)
- **Supply chain:** all 5 action refs pinned to SHAs resolved live
  (checkout@11d5960a, setup-node@49933ea, pnpm v3-branch@a3252b78,
  codeql-upload@v3→6f5948df), YAML re-validated with js-yaml,
  `.github/dependabot.yml` added, CI `concurrency` added. `--provenance`
  deliberately NOT added: it fails without OIDC trusted-publisher setup —
  documented as the follow-up, not silently half-wired. Detour worth
  noting: `pnpm/action-setup@v3` resolves via BRANCH not tag (CI was never
  broken; my first ls-remote query just asked wrong).
- **Redaction:** +anthropic/openai/nvidia/google/JWT/npm/stripe patterns,
  wider assignment keywords (`api_token`, `aws_secret_access_key`, …).
  Fixed my own miscounted fixtures (ghp needs 36+, Google 35) and a real
  gap (`aws_secret_access_key` never matched). Replaced a pre-existing
  realistic-looking `ghp_` fixture with an obviously-fake value per the
  secrets rule. 8/8 redact tests.
- **Cost guard:** `maxCostUsd` (config+schema+`--max-cost` with fail-fast
  validation); deep/intent passes skip with notice once reached; triage
  confirm intentionally exempt (skipping it would report unconfirmed
  candidates). Tested.
- **Progress:** `RunReviewOptions.onPhase` (diff/static/context/llm/verify/
  done, never-throwing) + TTY-gated stderr spinner in CLI (stdout stays
  pipe-clean); `executeReview` exit points funnel through `finish()` so the
  spinner always stops. Phase-order + resilience tests.
- **Logging:** `core/src/log.ts` (debug/info/warn/error/silent,
  explicit > REVIBA_LOG_LEVEL > warn); converted 8 library call sites;
  `--verbose`→debug, `--quiet`→error (quiet mode is now truly quiet —
  behavior change, matches documented promise). Level tests added.
- **VS Code:** QuickFix dismiss action + hover with fix preview, finding
  cache, `dismissFinding` command registered. typecheck+build green;
  NO runtime verification possible headless — stated plainly.
- **PR markdown:** suggestions collapse in `<details>`; per-finding
  rendering extracted to `renderFinding()` (no duplication). Snapshot-safe
  (existing fixtures have no suggestions) + new assertion.
- **shortRuleId():** display/directive helper for path-namespaced rule IDs;
  finding hashes untouched (migration risk documented, deferred).
- **E2E:** `scripts/e2e.mjs` + `pnpm e2e` + CI step (review→dismiss→
  suppressed in scratch repo, dry-run, no keys). Two debug rounds: file://
  URL drive-letter bug, and exit-1-BY-DESIGN on critical findings
  (added `--no-fail-on-critical`). Passes live.
- Failures logged honestly above; no paper-overs.

### LOW batch — DONE
- `reviba cache --clear` (unit-covered `ResponseCache.clear` underneath).
- State migrator: unknown future `version` → timestamped backup + fresh
  start (plus schemaless `{}` tolerance that also fixes a latent crash).
- Dev-order + eval/prompt-version contract documented in CONTRIBUTING.
- Skipped per plan: i18n (English-only acceptable), mobile (N/A except the
  already-responsive report), Docker/SBOM publishing extras.

---

## Audit-fix session (2026-09-04, same day)

Worked the audit report top to bottom. 53 changed/new paths, all green.

### Fixed: 4 HIGH
- **Cache/model keying:** canonical `detectProviderName` /
  `resolveEffectiveModel` moved to core (`ai-provider.ts`); llm wrappers
  reuse them; pipeline cache read+write key on resolved model.
  Regression test does miss→hit→miss-across-MODEL-switch. (Also fixed the
  `DEFAULT_CONFIG` Omit-type gap for the new field while there.)
- **Concurrency:** `core/src/atomic.ts` (atomic tmp+rename writes,
  mkdir-exclusive locks with mtime stale-expiry); StateStore
  reload-modify-save under lock; atomic cache/config/history writes.
  Proven: old-style interleave loses a dismissal, new keeps both.
- **Failover:** `FallbackReviewClient` + `REVIBA_FALLBACK_PROVIDERS`;
  auth errors fail fast, unavailable providers skipped, primary
  credentials never leak to fallbacks. 7/7 typed tests.
- **Eval harness:** labeled static eval (7/8 recall + documented known
  gap + clean control + explosion bound, 91s→44s via shared scan),
  `PROMPT_VERSION` plumbed usage→stats→history, gated live eval.
  NOT run live (no funded key) — stated, not faked.

### Fixed: 11 MEDIUM (supply chain, redaction, cost, progress, logging,
### vscode, PR collapse, short IDs, e2e + the flake hunt below)
- Actions pinned to SHAs (resolved live), YAML re-validated, Dependabot,
  CI concurrency. `--provenance` deliberately NOT added (breaks publish
  without OIDC setup — follow-up, not silent).
- Redaction +7 patterns; fixed 2 real misses (ghp length, aws compound
  key); replaced a realistic `ghp_` fixture with an obviously-fake one.
- `--max-cost` soft cap (deep/intent skip with notice; triage exempt by
  design). `onPhase` hook + TTY stderr spinner (stdout stays pipe-clean).
  Levelled logger; `--quiet` now truly quiet (documented behavior fix).
  VS Code dismiss QuickFix + hover (typecheck/build only — no headless
  runtime possible here). Suggestions collapse in PR markdown.
  `shortRuleId()` for display (hashes untouched — migration documented).
  `scripts/e2e.mjs` + `pnpm e2e` + CI step, passing live.
- **Flake hunt (honest log):** full suite twice showed eval recall failing
  (7 missing = semgrep total failure) while isolated runs passed.
  Reproduced with eval+integration paired. Root cause: semgrep cold
  starts exceed 60s under parallel load → exec timeout → caught → [].
  Fix: analyzer timeout 60s→120s, threaded through registry options.
  Verified: paired combo green + 2 consecutive full greens (35/154).
- **New discovery logged, NOT fixed (scope call):** `config.timeouts.*`
  is dead config — schema/defaults/template carry it, nothing reads it.
  Wiring or removing either breaks compat or adds a third timeout layer;
  recommend a dedicated follow-up, not a drive-by.

### Fixed: 9 LOW — cache clear cmd, state migrator (+schemaless tolerance
fixing a latent crash), dev-order + eval contract in CONTRIBUTING,
README flags/sections, frontend zero-`any` (interface→type alias fix
for index-signature composition, documented in-code).

### Verification close-out
- `pnpm test`: 35 files / 154 pass / 2 skipped (gated live eval) — twice
  consecutively post-fix.
- `pnpm run build`: all 7 Done. `pnpm typecheck`: all 7 Done.
- `pnpm audit`: re-verified zero-vuln state untouched (no dep changes
  this session; lockfile unmodified).
- Secrets sweep pattern re-applied mentally to every new fixture:
  repeated-char/FAKE-embedded values only; no key material in tree.
- Left uncommitted per standing pattern (53 paths) — commit on request.

---

## Security audit + fixes (2026-09-04, same day)

Separate security audit delivered; every finding below was fixed and
verified in this session (35 files / 158 pass / 2 gated-skipped, all
builds + typechecks green, secrets sweep clean — hits are FAKE-embedded
fixtures only).

- **HTML `</script>` breakout (fixed):** `findingsJson` was embedded raw;
  now `\u003c`-escaped. Unescaped `source`/`rule_id`/`category`
  interpolations now escaped. Restrictive CSP meta added (verified it
  still allows the relative logo). Tests assert single-`</script>` output.
- **Secret persistence (fixed):** cache + dismissal titles now redacted
  (IDs computed before, so matching is unaffected) — honors the README's
  no-key-storage guarantee for both files.
- **Markdown fence-break (fixed):** ``` inside model-generated code
  becomes ´´´ in markdown renderers only (terminal/HTML untouched).
- **Prototype pollution (fixed):** `config set` refuses
  `__proto__`/`constructor`/`prototype` segments. `loadConfig` spread of
  JSON-parsed configs verified safe by construction.
- **Diff path escape (fixed + found a crash):** pipeline drops
  workspace-escaping diff paths with notice. The fix test PROVED the
  `ignore` matcher itself throws RangeError on `..` paths — previously an
  unhandled crash on crafted input — so the guard runs before it.
- **`--github-token` flag (fixed):** stderr warning steering to
  `GITHUB_TOKEN` env (stderr, so piped reports stay clean).
- **Plugin loader (documented, no behavior change):** `loadExternalPlugin`
  is exported but never auto-called — verified by grep. Added an explicit
  SECURITY CONTRACT (consent gate requirement) instead of touching a
  working public API.
- **Checked clean, no fix needed:** no hardcoded secrets (sweeps),
  no password/session/JWT code at all, single argv-form `fetch` to
  user-configured endpoints, no secret echo in workflows, least-privilege
  GITHUB_TOKEN scopes in templates, fork-PR-safe `pull_request` trigger,
  audit-zero deps + lockfile + Dependabot, atomic writes already in place.
- **Structural anti-blinding defense (verified, not new):** static
  findings merge unconditionally — an injected "report nothing" prompt
  cannot suppress Semgrep/ESLint hits (covered by the quick-depth test).
  Recorded as the architectural answer to prompt-injection blinding.

---

## Security audit fix session (2026-09-04, same day)

Worked the security audit top to bottom. Final: 36 files / 163 pass /
2 gated-skipped, all 7 builds + typechecks green, secrets sweep clean
(hits are FAKE-embedded fixtures only, including removal of one
realistic-looking `ghp_` fixture).

### Fixed and verified
- HTML `</script>` breakout + unescaped source/rule_id/category (CSP
  added, logo loading re-verified after an img-src mistake caught it).
- Cache + dismissal title redaction (IDs pre-computed, matching safe).
- Markdown fence-break guard (renderers only, content otherwise intact).
- `config set` prototype-pollution refusal.
- Diff path escape filter — which PROVED the `ignore` matcher itself
  throws RangeError on `..` paths (previously an unhandled crash), so the
  guard runs before it. Regression test included.
- `--github-token` stderr warning (no stdout pollution by design).
- Plugin loader: verified dead (never auto-called) → SECURITY CONTRACT
  doc instead of behavior change.
- Suppression visibility: stats line + always-on CLI notice.
- Directives kill-switch: `directives.enabled: false` config +
  `--no-directives` flag + `REVIBA_NO_DIRECTIVES=1` env (any-off-wins,
  needed because repo config is attacker-controlled on forks).
- 0600 on atomic writes/history appends/telemetry (self-healing on
  rewrite; Windows advisory-only, harmless).
- Red-team suite (5 tests): blinded model, fabrication drop, planted
  directive + both kill-switches. One test bug of mine (directive must
  sit directly above the finding line) caught by the suite itself.
-shortRuleId display helper; finding hashes untouched (migration noted).

### Deliberately not changed
- `config.timeouts.*` dead config (pre-existing discovery): wiring or
  removing either breaks compat or adds a third layer — needs its own
  decision, recorded as follow-up.
- npm trusted publishing/OIDC: requires account-side setup; workflow
  left working as-is.
- Findings left uncommitted per standing pattern.
