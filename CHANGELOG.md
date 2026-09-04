# Changelog

All notable changes to Reviba are documented here.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).  
Versioning follows [Semantic Versioning](https://semver.org/).

---

## [0.1.0] — 2026-09-04 🎉 Initial Public Release

### Added

#### Core Pipeline (`@reviba/core`)
- Multi-language static analysis: Python, TypeScript/JavaScript, Go, Java
- AST context extraction via tree-sitter for accurate line-level context
- Ground Truth Verifier — anti-hallucination layer that cross-checks Claude findings against actual source code
- Response caching in `.reviba/cache/` — skip re-sending unchanged hunks to Claude on repeat runs
- Secret redaction (`--redact`) — masks API keys, tokens, private keys before sending to LLM
- Dismissal memory via `StateStore` — remembered dismissals persist across runs
- Config validation via Zod schema with helpful error messages
- Preset system: `default` / `cheap` (Haiku, 0.8 confidence) / `thorough` (Sonnet, 0.5 confidence)
- `loadConfig` supports `reviba.config.json`, `.revibarc.json`, `.reviba.json`

#### CLI (`reviba`)
- `reviba review` — review staged changes, branch diffs, specific commits, or raw diffs
- `reviba review --pr <N>` — fetch and review GitHub PR diffs directly
- `reviba review --preset <cheap|thorough|default>` — override cost/quality trade-off
- `reviba review --stats` — token usage + estimated cost per run
- `reviba review --dry-run` — static analysis only, no Claude API call
- `reviba review --redact` — secret masking
- `reviba review --max-files` / `--max-diff-size` — guard against oversized PRs
- `reviba review --no-cache` — force fresh analysis
- `reviba review -q / -v` — quiet / verbose output modes
- `reviba init` — interactive project setup (config, ignore file, Semgrep rules)
- `reviba doctor` — diagnostic checklist (API key, git, Semgrep, config)
- `reviba feedback` — open pre-filled GitHub issue for false positive/negative reports
- Multi-format output: terminal (coloured), Markdown, SARIF, HTML

#### LLM Integration (`@reviba/llm`)
- Claude integration with exponential backoff retry (429s, transients)
- Circuit breaker — stops hammering API after N consecutive failures
- Batch mode — packs small files into single Claude request within token budget
- Mock/dry-run client for offline/CI usage

#### Static Analyzers (`@reviba/analyzers`)
- Semgrep integration with `p/default` + `p/security-audit` rulesets
- ESLint integration with `eslint-plugin-security`
- Custom Semgrep rules (`rules/security.yaml`): SQL injection, XSS, path traversal, hardcoded secrets, eval injection, SSRF, prototype pollution

#### GitHub Integration (`@reviba/github`)
- GitHub PR bot — posts inline review comments on PR diff hunks
- `REVIBA_GITHUB_TOKEN` / `GITHUB_TOKEN` support
- GitHub Actions workflow (`reviba-review.yml`)

#### VS Code Extension (`reviba-vscode`) — *Alpha*
- Inline squiggles via `vscode.DiagnosticCollection`
- Problems panel integration
- Commands: `Reviba: Review Current File`, `Reviba: Review Staged Changes`, `Reviba: Clear All Diagnostics`
- Status bar item with live finding count
- Config panel: preset, minSeverity, confidence, redact, dryRun

#### Distribution
- Published to npm as `reviba` — zero-install via `npx reviba@latest`
- Self-contained CLI bundle via `tsup` with all workspace dependencies inlined
- GitHub Actions release workflow with `npm publish` on tag push

### Documentation
- `README.md` — full setup, usage, CI integration guide
- `docs/validation.md` — real-world OSS validation results
- `docs/dogfooding.md` — 15-PR dogfood trial with honest precision/recall metrics
- `docs/triage-process.md` — weekly triage SLAs, v0.2.0 milestone scope
- `CONTRIBUTING.md` — plugin API, rule authoring, development setup

---

## [Unreleased] — v0.2.0 (Target: 2026-10-01)

See [`docs/triage-process.md`](docs/triage-process.md) for planned scope.
