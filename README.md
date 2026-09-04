<p align="center">
  <img width="220" height="220" alt="logo" src="https://github.com/user-attachments/assets/bff8c0fc-9ed9-4837-b187-3aaff23d4a78" />
</p>

<h1 align="center">Reviba — AI-Powered Senior Code Review</h1>

<p align="center">
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?logo=node.js&logoColor=white" alt="Node.js"/></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white" alt="TypeScript"/></a>
  <a href="https://semgrep.dev/"><img src="https://img.shields.io/badge/Static%20Analysis-Semgrep%20%2B%20ESLint-4B32C3" alt="Semgrep"/></a>
  <img src="https://img.shields.io/badge/AI-Anthropic%20%7C%20OpenAI%20%7C%20NVIDIA%20NIM%20%7C%20Google%20AI-8B5CF6" alt="Multi-provider AI"/>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"/></a>
</p>

<p align="center">
  <b>Works with any OpenAI-compatible AI provider — Anthropic Claude, OpenAI GPT-4o, NVIDIA NIM, Google Gemini, or your own self-hosted model.</b>
</p>

> **Reviba is NOT a code generator.** It deeply reviews existing code — finding logic bugs, security vulnerabilities, and architectural anti-patterns — giving structured, explainable feedback like a senior staff engineer on a PR review.

---

## 🤖 AI Provider Support

Reviba auto-detects your provider from environment variables. Set **one** of:

| Provider | Environment Variable | Default Model |
|----------|---------------------|---------------|
| **Anthropic** (default) | `ANTHROPIC_API_KEY` | `claude-3-7-sonnet-20250219` |
| **OpenAI** | `OPENAI_API_KEY` | `gpt-4o` |
| **NVIDIA NIM** | `NVIDIA_API_KEY` | `meta/llama-3.1-70b-instruct` |
| **Google AI** | `GOOGLE_API_KEY` | `gemini-2.0-flash` |
| **Custom / Self-hosted** | `REVIBA_API_KEY` + `REVIBA_BASE_URL` | any OpenAI-compat model (Ollama, vLLM, LM Studio, Together AI, OpenRouter, self-hosted) |

Override at runtime:
```bash
# Use OpenAI GPT-4o
OPENAI_API_KEY=sk-... reviba review --provider openai

# Use NVIDIA NIM (Llama 3.1 70B)
NVIDIA_API_KEY=nvapi-... reviba review --provider nvidia --model meta/llama-3.1-70b-instruct

# Use Google Gemini 2.0 Flash
GOOGLE_API_KEY=AIza... reviba review --provider google --model gemini-2.0-flash

# Use local Ollama (OpenAI-compat endpoint)
reviba review --provider custom --base-url http://localhost:11434/v1 --model llama3.1 --dry-run
```

**Anthropic-compatible gateway** (e.g. TokenRouter serving third-party models) — no code change needed, just point the Anthropic provider at the gateway:

```bash
export ANTHROPIC_BASE_URL="https://api.tokenrouter.com"
export ANTHROPIC_AUTH_TOKEN="<your-gateway-token>"
export MODEL="z-ai/glm-5.3-free"
reviba review --stats
```

Model resolution order (all providers): `--model` flag > `reviba.config.json` `model` > `REVIBA_MODEL` > `MODEL` > preset-implied default (`--preset`) > provider default. Provider selection: `--provider` / `--base-url` flags > `REVIBA_PROVIDER` > config file > first matching API key in env.

### Controlling cost

```bash
reviba review --local --stats          # free tier: static analysis only, $0.00
reviba review --depth quick --stats    # same as --local
reviba review --triage-model gpt-4o-mini --stats   # cheap triage + main-model confirm
```

To measure triage savings on your own diffs, run the same review with and
without `--triage-model` and compare the `Tokens` / `Estimated cost` lines
from `--stats`. Expect meaningful savings when the cheap model is an order
of magnitude cheaper per token; the confirm pass re-reads the diff, so
savings shrink on tiny diffs where the fixed prompt overhead dominates.

```bash
reviba review --max-cost 0.50 --stats    # skip optional extra passes once $0.50 is reached
```

### Reliability

```bash
REVIBA_FALLBACK_PROVIDERS="openai,google" reviba review   # fail over on transport/5xx/429 (never on auth errors)
REVIBA_LOG_LEVEL=debug reviba review --dry-run            # debug | info | warn | error | silent (default warn)
```

---

## 🗂️ Local Files & Suppression

Reviba keeps everything under `.reviba/` (gitignored): `cache/` (hunk
responses), `history.jsonl` (per-run finding metadata for `trends` —
disable with `REVIBA_NO_HISTORY=1`), `state.json` (dismissals),
`telemetry.log` (only with `REVIBA_TELEMETRY=1`), and `rules/` (your own
Semgrep `*.yml`/`*.yaml` rules, auto-loaded).

```bash
// reviba-ignore-next-line [rule-or-category] -- reason for security findings
// reviba-ignore-file
reviba cache --clear
```

`security`-category findings are only suppressed with an explicit
`-- reason`; without one they survive and Reviba warns. Whole-file
ignores always apply. Suppressions are always counted and printed, never
silent — but directives are author-controlled, so when reviewing
untrusted code (CI on fork PRs) disable them: `reviba review
--no-directives`, `directives.enabled: false`, or `REVIBA_NO_DIRECTIVES=1`.

---

## 🌟 Key Capabilities

- **Multi-Provider AI**: Anthropic Claude, OpenAI, NVIDIA NIM, Google Gemini — or any OpenAI-compatible endpoint. Zero code change needed.
- **Hybrid Ground-Truth Pipeline**: Combines Semgrep + ESLint static analysis and AST context extraction with LLM reasoning to eliminate hallucinations.
- **Anti-Hallucination Grounding Engine**: Discards findings citing non-existent lines or fabricated files by cross-verifying against disk and diff hunk ranges.
- **Multi-Language Support**: Python, TypeScript/JavaScript, Go, Java, Rust — with built-in security rules (Semgrep) and AST context extraction.
- **Response Hunk Caching**: `.reviba/cache/` avoids re-sending unchanged hunks on repeat runs.
- **Resilience**: Exponential backoff + circuit breaker on 429s and transient errors.
- **Security-First**: Deny-list blocks secrets/keys from leaving the machine; `--redact` masks tokens before LLM calls.
- **Preset System**: `--preset cheap` (fast + low-cost), `--preset thorough` (deep analysis), `--preset default`.
- **Depth Tiers**: `--depth quick` (static only, free), `standard`, `deep` (extra cross-file LLM pass). `--local` is the free static-only tier.
- **Triage-Then-Confirm**: `--triage-model <cheap>` runs candidates on a cheap model and confirms on your main model to cut cost.
- **Live GitHub PR Bot**: Deduplicated inline PR comments that update existing threads.
- **Multi-Format Reports**: Terminal (ANSI), Markdown, SARIF v2.1.0, interactive HTML.
- **VS Code Extension**: Inline squiggles + Problems panel via `reviba-vscode` (alpha).

---

## 🚀 Quick Start

> **Note:** `reviba` is not on the npm registry yet, so `npx reviba` will 404.
> Until the first tagged release, install from source once (global link):
> ```bash
> git clone https://github.com/reviba/reviba.git && cd reviba
> pnpm install && pnpm run build
> npm link ./packages/cli   # exposes the `reviba` command everywhere
> ```
> Afterwards `reviba …` works in any repository. (Requires Node.js ≥ 20,
> git, and `pip install semgrep` for static analysis.)

### 1. Run a review
```bash
# Anthropic Claude (default)
export ANTHROPIC_API_KEY="sk-ant-..."
reviba review

# OpenAI GPT-4o
export OPENAI_API_KEY="sk-..."
reviba review --provider openai

# NVIDIA NIM (free tier available)
export NVIDIA_API_KEY="nvapi-..."
reviba review --provider nvidia

# No API key — static analysis only
reviba review --dry-run
```

### 2. Initialize your repository
```bash
reviba init
```
Generates:
- `reviba.config.json`: project config (provider, model, thresholds, analyzers)
- `.reviba/ignore`: gitignore-style exclusion list
- `.github/workflows/reviba.yml`: ready-to-use GitHub Action

---

## 💻 CLI Commands & Options

```
Usage: reviba [command] [options]

Commands:
  review [options]               Review code changes from git diff or pull request
  init [options]                 Initialize configuration, ignore list, and CI workflow
  dismiss [options] <findingId>  Dismiss a finding so Reviba suppresses it in future runs
  undismiss <findingId>          Restore a previously dismissed finding
  state [options]                List or manage dismissed findings
  trends [options]               Report recurring issue patterns from local history
  explain <findingId>            Show origin, sightings, dismissal, and current code for a finding
  config [set|get|validate]      Manage reviba.config.json values by dot-path
  doctor                         Diagnose the local environment
  feedback                       Open a pre-filled issue template
```

### `reviba review` Flags

| Flag | Description | Default |
|:---|:---|:---|
| `--staged` | Review only staged git changes | `false` |
| `--base <branch>` | Compare against a base branch (e.g. `main`) | `undefined` |
| `--head <branch>` | Head branch when comparing with base | `HEAD` |
| `--commit <hash>` | Review changes in a specific commit | `undefined` |
| `--pr <number>` | Review a GitHub Pull Request via Octokit | `undefined` |
| `-f, --format <fmt>` | Output format: `terminal`, `markdown`, `sarif`, `html` | `terminal` |
| `-o, --output <file>` | Write report to file | `stdout` |
| `--min-severity <lvl>`| Minimum severity: `critical`, `warning`, `suggestion` | `suggestion` |
| `--confidence <0..1>`| Minimum confidence threshold | `0.6` |
| `--stats` | Show token usage, cost estimation, cache hits, execution time | `false` |
| `--redact` | Mask API keys and private tokens before sending to LLM | `false` |
| `--max-files <n>` | Truncate review if PR changes exceed this limit | `50` |
| `--max-diff-size <b>`| Truncate diff if byte size exceeds limit | `512000` (500KB) |
| `--no-cache` | Disable response caching | `false` |
| `--no-directives` | Ignore reviba-ignore directives (untrusted code) | `false` |
| `--no-fail-on-critical` | Return exit code 0 even if critical findings exist | `false` |
| `--dry-run` | Run static analysis and mock LLM reasoning offline | `false` |
| `--provider <name>` | AI provider: `anthropic`, `openai`, `nvidia`, `google`, `custom` | auto-detect from env |
| `--base-url <url>` | Custom API base URL for OpenAI-compatible / self-hosted providers | provider default |
| `--model <model>` | Model override (beats config file and `REVIBA_MODEL`/`MODEL` env) | provider default |
| `--preset <name>` | Config preset: `default`, `cheap`, `thorough` | `default` |
| `--watch` | Re-run review on file save (exit with Ctrl+C) | `false` |
| `--depth <tier>` | `quick` (static only, free), `standard`, `deep` (extra cross-file LLM pass) | `standard` |
| `--local` | Local-only free tier: static analysis, no LLM calls (same as `--depth quick`) | `false` |
| `--triage-model <model>` | Triage-then-confirm: cheap model proposes, main model confirms | unset (single pass) |
| `--max-cost <usd>` | Soft spend cap: skip optional extra passes (deep, intent) once reached | unset (uncapped) |
| `--intent-match` | Check diff against commit message / PR description (experimental) | `false` |

---

## ⚙️ Configuration (`reviba.config.json`)

```json
{
  "minSeverity": "suggestion",
  "confidenceThreshold": 0.6,
  "failOnSeverity": "critical",
  "model": "claude-3-7-sonnet-20250219",
  "maxFiles": 50,
  "maxDiffSize": 512000,
  "batchTokenLimit": 15000,
  "cacheEnabled": true,
  "redactSecrets": true,
  "timeouts": {
    "semgrepMs": 60000,
    "eslintMs": 30000,
    "llmMs": 120000
  },
  "severityOverrides": {
    "packages.analyzers.rules.javascript-hardcoded-secret": "critical"
  },
  "analyzers": {
    "semgrep": {
      "enabled": true,
      "config": ["p/default", "p/security-audit"]
    },
    "eslint": {
      "enabled": true
    },
    "treeSitter": {
      "enabled": true,
      "maxContextLines": 60
    }
  },
  "ignore": [
    "**/node_modules/**",
    "**/dist/**",
    "**/vendor/**",
    "**/*.min.js"
  ]
}
```

---

## 🤖 GitHub Actions Workflow

Add `.github/workflows/reviba.yml` to your repository (or run `reviba init`
to generate it, including SARIF upload to code scanning):

```yaml
name: Reviba Code Review

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write
  security-events: write

jobs:
  review:
    name: Reviba AI Review
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Code
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          fetch-depth: 0

      - name: Set up Node.js
        uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with:
          node-version: 20

      - name: Set up Python & Semgrep
        run: |
          python -m pip install --upgrade pip
          pip install semgrep

      - name: Install Reviba
        run: |
          if ! npx --yes reviba@latest --version >/dev/null 2>&1; then
            corepack enable
            git clone --depth 1 https://github.com/reviba/reviba.git /tmp/reviba
            cd /tmp/reviba
            pnpm install --frozen-lockfile=false
            pnpm run build
            npm link ./packages/cli
          fi

      - name: Run Reviba Review
        env:
          # Pick ONE provider key: Anthropic, OpenAI, NVIDIA NIM, Google AI,
          # or REVIBA_API_KEY + REVIBA_BASE_URL for any OpenAI-compatible endpoint
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          NVIDIA_API_KEY: ${{ secrets.NVIDIA_API_KEY }}
          GOOGLE_API_KEY: ${{ secrets.GOOGLE_API_KEY }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          reviba review \
            --pr ${{ github.event.pull_request.number }} \
            --format sarif --output reviba.sarif \
            --redact \
            --stats

      - name: Upload SARIF to code scanning
        uses: github/codeql-action/upload-sarif@6f5948dfacef28e207b48d0905cf90c03365536d # v3
        with:
          sarif_file: reviba.sarif
          category: reviba
```

---

## 🔒 Security & Privacy

1. **Default Deny-List**: Reviba automatically ignores sensitive files like `.env*`, `*.pem`, `*.key`, `id_rsa*`, and credentials files.
2. **Secret Redaction**: When `--redact` is enabled, private keys, AWS access keys, GitHub tokens, and auth headers are masked with `[REDACTED_SECRET]` before transmission.
3. **No Key Storage**: Reviba never writes API keys or raw credentials to cache files or `.reviba/state.json`.

---

## ⚖️ Comparison Matrix

| Capability | Raw Semgrep / ESLint | GitHub Copilot PR Review | Manual Senior Review | **Reviba** |
|:---|:---:|:---:|:---:|:---:|
| **Underlying Engine** | Lexical AST patterns | Raw LLM prompt | Human engineering judgment | **Hybrid: Semgrep AST + your LLM (Claude / GPT / NIM / Gemini) + Ground Truth Verifier** |
| **False Positive Rate** | High (flags normal strings & test fixtures) | Medium (hallucinates APIs & invalid lines) | Low | **Ultra-Low** (Eliminated via LLM reasoning & grounding) |
| **Hallucination Risk** | Zero | High (cites phantom lines) | Zero | **Zero** (Anti-hallucination engine discards ungrounded lines) |
| **Syntactic Context** | Single rule boundary | Truncated diff chunk | Full codebase understanding | **Enclosing AST blocks (classes, functions, interfaces)** |
| **Dismissal Memory** | Inline `nosemgrep` comments | None (re-flags on commit push) | Review thread memory | **Persistent state store (`reviba dismiss <id>`)** |
| **Response Caching** | Tool cache only | None (re-bills tokens on every push) | Human memory | **SHA-256 hunk response cache (`.reviba/cache/`)** |
| **Offline / Dry-Run** | Full | None | Full | **Full (`--dry-run` runs static rules offline)** |
| **Cost Control** | Free | Flat seat license | Expensive engineering hours | **Pay-per-token with context batching & triage tiers** |

---

## 🚫 When Reviba is NOT the Right Tool

To set expectations honestly, Reviba is purposefully constrained:
1. **Not a Code Generator**: Reviba will never write boilerplate, generate classes, or auto-complete code like Claude Code or Cursor. Its only job is review.
2. **Not a Replacement for Architectural Review**: Reviba cannot determine whether your microservices topology, domain models, or database schema designs make business sense. Senior humans must still review architecture.
3. **Not a Whole-Repository Taint Engine**: Reviba evaluates changed PR diffs and their surrounding AST scope. If a taint source is in file A and the sink is 4 hops away in file D without being touched in the PR, inter-procedural whole-repo analysis tools (e.g. CodeQL) are better suited.

---

## 📄 License

MIT © Reviba Authors

