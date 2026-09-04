# ⚡ Reviba: AI-Powered Senior Code Review Assistant

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Semgrep](https://img.shields.io/badge/Static%20Analysis-Semgrep%20%2B%20ESLint-4B32C3)](https://semgrep.dev/)
[![Claude](https://img.shields.io/badge/LLM-Claude%203.7%20Sonnet-D97706)](https://anthropic.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Reviba is NOT a code generator.** Its sole purpose is to deeply review existing code: finding logic bugs, security vulnerabilities, and architectural anti-patterns while giving structured, explainable feedback like a senior staff engineer conducting a PR review.

---

## 🌟 Key Capabilities

- **Hybrid Ground-Truth Pipeline**: Combines deterministic static analysis (Semgrep, ESLint) and AST context extraction with Claude 3.7 reasoning to eliminate LLM hallucinations.
- **Anti-Hallucination Grounding Engine**: Discards findings citing non-existent lines or fabricated files by cross-verifying citations against physical disk and diff hunk ranges.
- **Multi-Language Support**: Built-in rules and syntactic extractors for **Python**, **TypeScript / JavaScript**, **Go**, and **Java**.
- **Response Hunk Caching**: Hashed response cache (`.reviba/cache/`) avoids re-sending unchanged hunks on repeated runs to slash latency and API costs.
- **Resilience & Rate-Limiting**: Exponential backoff with jitter on 429s and 5xx errors; circuit breaker prevents crashes when analyzers are unavailable.
- **Security-First**: Default deny-list prevents secrets/credentials (`.env`, `*.pem`, `id_rsa*`) from leaving the local machine; optional `--redact` mode masks tokens before sending to LLM.
- **Persistent Dismissal Memory**: Dismiss false positives or accepted risks with `reviba dismiss <id> --reason "..."`; Reviba remembers across reviews in `.reviba/state.json`.
- **Live GitHub PR Bot**: Deduplicated inline PR comments (`<!-- reviba-finding-id: <hash> -->`) that update existing review threads instead of spamming duplicates.
- **Multi-Format Reports**: Terminal (ANSI), Markdown, SARIF v2.1.0 (GitHub Code Scanning), and self-contained interactive HTML dashboards.

---

## 🚀 Quick Start

### 1. Run without installing (`npx`)
```bash
# Review current unstaged or staged git changes
export ANTHROPIC_API_KEY="your-anthropic-key"
npx reviba review

# Review against main branch with performance stats
npx reviba review --base main --stats

# Offline / Dry-run verification (no LLM API key required)
npx reviba review --dry-run
```

### 2. Initialize your repository
```bash
npx reviba init
```
This generates:
- `reviba.config.json`: Project configuration (thresholds, analyzers, rules)
- `.reviba/ignore`: Gitignore-style path exclusion list
- `.github/workflows/reviba.yml`: Ready-to-use GitHub Action for PR reviews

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
| `--no-fail-on-critical` | Return exit code 0 even if critical findings exist | `false` |
| `--dry-run` | Run static analysis and mock LLM reasoning offline | `false` |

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

Add `.github/workflows/reviba.yml` to your repository:

```yaml
name: Reviba Code Review

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  review:
    name: Reviba AI Review
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Code
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Set up Python & Semgrep
        run: |
          python -m pip install --upgrade pip
          pip install semgrep

      - name: Run Reviba Review
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          npx reviba review \
            --pr ${{ github.event.pull_request.number }} \
            --redact \
            --stats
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
| **Underlying Engine** | Lexical AST patterns | Raw LLM prompt | Human engineering judgment | **Hybrid: Semgrep AST + Claude 3.7 + Ground Truth Verifier** |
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

