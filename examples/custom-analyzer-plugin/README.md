<p align="center">
  <img src="../../logo/logo.png" alt="Reviba Logo" width="140"/>
</p>

# Example Custom Reviba Analyzer Plugin

This directory contains a complete, working example of a third-party static analyzer plugin for Reviba that flags stray `console.log()` calls in modified lines.

## How It Works

1. Implements `AnalyzerPlugin` from `@reviba/core`:
   - `supports(filePath)`: declares which files to inspect (`.js`, `.ts`, etc.).
   - `isAvailable()`: verifies tool availability (pure TypeScript rules return `true`).
   - `analyze(files, options)`: scans files, checks diff range boundaries, and emits structured `Finding[]` objects with deterministic `id` hashes.

2. To register this plugin in a project's `reviba.config.json`:
   ```json
   {
     "plugins": [
       "./plugins/my-custom-analyzer.js"
     ]
   }
   ```
