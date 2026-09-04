# Create false-positives tracker
'FP ID | Date | Rule | Description | Status
-------|------|------|-------------|-------
(none yet) | | | | No false positives reported for v0.1.0' | Set-Content "c:\Users\asus\OneDrive\Desktop\Reviba\docs\false-positives.md" -Encoding UTF8

# Create VS Code extension README
@'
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

## Requirements

- VS Code >= 1.85.0
- `ANTHROPIC_API_KEY` set in environment (or `reviba.anthropicApiKey` setting)
- git repository open as workspace

## Extension Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `reviba.anthropicApiKey` | `""` | Anthropic API key |
| `reviba.preset` | `"default"` | `default` / `cheap` (Haiku) / `thorough` (Sonnet deep) |
| `reviba.minSeverity` | `"suggestion"` | Minimum severity to show |
| `reviba.confidenceThreshold` | `0.6` | Confidence filter (0–1) |
| `reviba.redactSecrets` | `false` | Mask secrets before sending to Claude |
| `reviba.dryRun` | `false` | Static analysis only (no API call) |

## Building

```bash
pnpm --filter reviba-vscode run build
```

## Packaging as .vsix

```bash
pnpm --filter reviba-vscode run package
```
