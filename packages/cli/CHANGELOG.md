# reviba

## 0.2.0

### Minor Changes

- 002b988: Multi-provider AI support, unified branding, and gateway compatibility
  
  - Use any provider with a single API key: Anthropic Claude, OpenAI GPT,
    NVIDIA NIM, Google Gemini, or any OpenAI-compatible endpoint (Ollama,
    vLLM, Together AI, OpenRouter, self-hosted) — plus Anthropic-compatible
    gateways via `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` and a generic
    `MODEL` env override
  - Fix provider/model auto-detection being shadowed by baked defaults;
    documented precedence: config file > `REVIBA_MODEL`/`MODEL` env >
    preset default > provider default
  - Fix VS Code extension: wrong `Finding` field names broke all
    diagnostics, wrong AST extractor call, invalid pipeline option;
    extension now uses `UniversalReviewClient` for every provider
  - Standardize on `logo/logo.png` across README, docs, HTML/Markdown
    reports, extension icon, and Docker image
  - `action.yml`, `reviba init`, `reviba doctor`, and all docs cover every
    provider instead of Anthropic-only
  
  Second batch (same release line):
  - New commands: `reviba trends` (recurring-issue analytics from local
    history), `reviba explain <id>` (origin/sightings/dismissal/live code),
    `reviba config set/get`, `reviba review --watch`
  - Review depth tiers (`--depth quick|standard|deep`), `--local` free tier,
    `--triage-model` triage-then-confirm pipeline, `--model` flag,
    experimental `--intent-match` against commit/PR intent
  - Rust support (Semgrep rule + AST contexts) and AST audit fixes
    (Python `async def`, TS property arrows, Java records/interfaces)
  - `reviba-ignore-next-line` / `reviba-ignore-file` directives (security
    findings require a reason), HTML before/after diff view
  - `.reviba/rules/` custom Semgrep rules; SARIF upload to code scanning;
    install-from-source fallback until the npm release
  - Fixes: ship built-in Semgrep rules with every bundle (they were silently
    missing), merge dedup for overlapping rules, VS Code pipeline wiring

### Patch Changes

- Updated dependencies [002b988]
  - @reviba/core@0.2.0
  - @reviba/llm@0.2.0
  - @reviba/report@0.2.0
  - @reviba/analyzers@0.2.0
  - @reviba/github@0.2.0
