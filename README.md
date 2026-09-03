# Reviba ⚡

> **AI-Powered Code Review Assistant** (Static Analysis + Claude LLM Reasoning)

Reviba is an authoritative, explainable code review tool designed to act like a Senior Staff Engineer on your Pull Requests and local git diffs. Reviba does **NOT** generate code — its sole responsibility is to deeply review existing code, flag bugs, security vulnerabilities, and architectural smells, and provide structured, explainable feedback with suggested fixes.

---

## Key Features

- **Hybrid Analysis Pipeline**: Combines deterministic static analysis (Semgrep, ESLint) with deep Claude LLM reasoning.
- **AST Context Extraction**: Uses syntactic AST parsing (tree-sitter / TypeScript AST) to feed Claude the full enclosing function or class context, not just isolated diff lines.
- **Strictly Grounded Findings**: Every finding cites exact file and line spans with verbatim code snippets. Zero hallucination.
- **Deduplication & Dismissal Memory**: Built-in state store (`.reviba/state.json`) tracks and suppresses previously dismissed findings.
- **Multi-Format Output**:
  - **Terminal**: High-contrast, formatted terminal UI with severity badges and syntax fixes.
  - **Markdown**: GitHub PR comment and CI summary ready.
  - **SARIF v2.1.0**: Native OASIS SARIF output for the GitHub Code Scanning security tab.
  - **HTML**: Standalone interactive report with client-side filtering.
- **GitHub Integration**: Inline PR reviews with suggestion diff blocks via Octokit.

---

## Architecture

```
Reviba/
├── action.yml                         # GitHub Action composite workflow
├── Dockerfile                         # Containerized CI runner
├── reviba.config.json                 # Project configuration
└── packages/
    ├── core/                          # Diff parser, state store, types, pipeline coordinator
    ├── analyzers/                     # Semgrep, ESLint, AST context extractor
    ├── llm/                           # Anthropic Claude client, prompts, structured tool schema
    ├── report/                        # Terminal, Markdown, SARIF, and HTML renderers
    ├── github/                        # Octokit PR review & inline comments
    └── cli/                           # Commander CLI entrypoint (`reviba`)
```

---

## Pipeline Flow

```
[ Git Diff / PR Diff ]
         │
         ▼
[ Parse Changed Files & Line Ranges ]
         │
         ├────────────────────────────────────────┐
         ▼                                        ▼
[ Static Analyzers ]                     [ AST Context Extractor ]
(Semgrep, ESLint)                        (Enclosing functions & classes)
         │                                        │
         └──────────────────┬─────────────────────┘
                            ▼
           [ Anthropic Claude Reasoning Layer ]
         (Grounded prompt + Structured tool_use)
                            │
                            ▼
               [ Merge & Deduplicate Findings ]
                            │
                            ▼
          [ Filter Dismissed Findings (.reviba/) ]
                            │
                            ▼
  [ Output: Terminal | Markdown | SARIF | HTML | GitHub PR ]
```

---

## Quick Start

### Installation

```bash
pnpm install
pnpm run build
npm link ./packages/cli
```

### Environment Variables

```bash
export ANTHROPIC_API_KEY="your-anthropic-api-key"
# Optional:
export ANTHROPIC_MODEL="claude-3-7-sonnet-20250219"
export GITHUB_TOKEN="ghp_..."
```

---

## CLI Usage

### 1. Review Local Git Changes

```bash
# Review unstaged or staged changes
reviba review

# Review only staged changes
reviba review --staged

# Review against main branch
reviba review --base main

# Review in dry-run mode (runs static analysis without calling LLM API)
reviba review --dry-run
```

### 2. Exporting Reports

```bash
# Terminal output (default)
reviba review

# Markdown report for PR description
reviba review --format markdown -o review.md

# SARIF report for GitHub Code Scanning
reviba review --format sarif -o reviba.sarif

# Interactive standalone HTML report
reviba review --format html -o review.html
```

### 3. Dismissing Findings

Dismiss false positives or accepted risks so they are never flagged again:

```bash
# Dismiss by finding ID
reviba dismiss a1b2c3d4e5f67890 --reason "Internal debug endpoint only"

# List all dismissed findings
reviba state

# Clear dismissed state
reviba state --clear
```

### 4. GitHub PR Review

```bash
reviba review --pr 42 \
  --github-token "$GITHUB_TOKEN" \
  --github-repo "owner/repo"
```

---

## Configuration (`reviba.config.json`)

```json
{
  "$schema": "https://reviba.dev/schema.json",
  "minSeverity": "suggestion",
  "confidenceThreshold": 0.6,
  "model": "claude-3-7-sonnet-20250219",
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
    "**/.git/**"
  ]
}
```

---

## GitHub Action Usage

Add `.github/workflows/reviba.yml`:

```yaml
name: Reviba Code Review

on:
  pull_request:
    types: [opened, synchronize]

jobs:
  review:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      security-events: write

    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Run Reviba Review
        uses: ./
        with:
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          github-token: ${{ secrets.GITHUB_TOKEN }}
          min-severity: 'warning'
          format: 'markdown'
```
