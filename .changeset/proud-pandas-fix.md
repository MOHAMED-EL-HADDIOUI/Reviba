---
"reviba": patch
"@reviba/core": patch
"@reviba/llm": patch
"@reviba/analyzers": patch
"@reviba/report": patch
"reviba-vscode": patch
---

Audit-fix batch: correctness, resilience, and evaluation

- Fix hunk cache keying on the resolved model (previously served one
  model's cached findings to another when switching via env)
- Atomic state/cache writes plus file locking for parallel runs
- Provider failover via `REVIBA_FALLBACK_PROVIDERS` (transport/5xx/429
  only, never auth errors)
- Static eval harness with labeled fixtures, clean-file control, and
  prompt-version tracking; live model eval behind `REVIBA_EVAL_LIVE=1`
- `--max-cost` soft cap, TTY-gated progress display, levelled logging
- `reviba-ignore` directives, HTML before/after diff view, Rust support,
  `reviba trends`/`explain`/`config`/`--watch`, SARIF upload, `.reviba/rules`
- More generous Semgrep timeouts for loaded machines; SHA-pinned CI
  actions; Dependabot; zero-`any` frontend typing
