<p align="center">
  <img src="../../logo/logo.png" alt="Reviba Logo" width="160"/>
</p>

# Reviba VS Code Extension

> AI-powered senior code review — inline squiggles, Problems panel integration.

## Features

- **Inline squiggles** for security findings (critical → orange warning, suggestion → info hint)
- **Problems panel** integration — all findings appear in VS Code's Problems tab
- **Status bar** — live finding count, click to trigger review
- **Commands**:
  - `Reviba: Review Current File` — reviews the active editor document
  - `Reviba: Review Staged Changes` — reviews git staged changes in the workspace
  - `Reviba: Clear All Diagnostics` — removes all Reviba markers

## AI Provider Setup

Pick **one** provider — set its key (or the matching `reviba.*` setting):

| Provider | Environment Variable | Setting | Default Model |
|----------|---------------------|---------|---------------|
| **Anthropic** | `ANTHROPIC_API_KEY` | `reviba.apiKey` + `reviba.provider: "anthropic"` | `claude-3-7-sonnet-20250219` |
| **OpenAI** | `OPENAI_API_KEY` | `reviba.apiKey` + `reviba.provider: "openai"` | `gpt-4o` |
| **NVIDIA NIM** | `NVIDIA_API_KEY` | `reviba.apiKey` + `reviba.provider: "nvidia"` | `meta/llama-3.1-70b-instruct` |
| **Google AI** | `GOOGLE_API_KEY` | `reviba.apiKey` + `reviba.provider: "google"` | `gemini-2.0-flash` |
| **Custom (any OpenAI-compatible API)** | `REVIBA_API_KEY` + `REVIBA_BASE_URL` | `reviba.provider: "custom"` + `reviba.baseUrl` | your model via `reviba.model` |

If no key is found, the extension runs in dry-run (static-only) mode.

## Requirements

- VS Code >= 1.85.0
- One provider API key (see table above), or dry-run mode
- git repository open as workspace

## Extension Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `reviba.apiKey` | `""` | API key for the selected `reviba.provider` |
| `reviba.anthropicApiKey` | `""` | Legacy Anthropic API key (use `reviba.apiKey` instead) |
| `reviba.provider` | `"anthropic"` | `anthropic` / `openai` / `nvidia` / `google` / `custom` |
| `reviba.model` | `""` | Model override (empty = provider default) |
| `reviba.baseUrl` | `""` | Custom base URL for `custom` provider (e.g. `http://localhost:11434/v1` for Ollama) |
| `reviba.preset` | `"default"` | `default` / `cheap` (Haiku) / `thorough` (Sonnet deep) |
| `reviba.minSeverity` | `"suggestion"` | Minimum severity to show |
| `reviba.confidenceThreshold` | `0.6` | Confidence filter (0–1) |
| `reviba.redactSecrets` | `false` | Mask secrets before sending to the AI provider |
| `reviba.dryRun` | `false` | Static analysis only (no API call) |

## Building

```bash
pnpm --filter reviba-vscode run build
```

## Packaging as .vsix

```bash
pnpm --filter reviba-vscode run package
```
