# Contributing to Reviba

Thank you for your interest in contributing to Reviba! This guide provides an overview of the codebase architecture, setup instructions, and step-by-step walkthroughs for extending Reviba with new static analyzers and language support.

---

## 🏗️ Monorepo Architecture

Reviba is structured as a pnpm workspace with strict package boundaries:

```
packages/
├── core/         # Pipeline coordinator, git diff parser, state store, cache, grounding verifier
├── analyzers/    # Static analyzer registry, Semgrep runner, ESLint runner, AST context extractor
├── llm/          # Anthropic Claude SDK integration, tool schemas, prompts, resilience/backoff
├── report/       # Report renderers: Terminal (ANSI), Markdown, SARIF v2.1.0, HTML
├── github/       # Octokit GitHub PR bot with deduplicated inline reviews and summary syncing
└── cli/          # Commander.js CLI entrypoint (`reviba`)
```

---

## 🛠️ Development Setup

### Prerequisites
- **Node.js**: >= 20.0.0
- **pnpm**: >= 9.x
- **Python 3 & Semgrep**: (optional for running live Semgrep checks)

```bash
# Clone the repository
git clone https://github.com/reviba/reviba.git
cd reviba

# Install dependencies across all packages
pnpm install

# Build all packages
pnpm run build

# Run unit and integration tests
pnpm test
```

> Command order matters: `typecheck` resolves workspace packages via their
> compiled `dist/` output, so always `pnpm run build` before
> `pnpm typecheck`. `pnpm test` works without a build (vitest aliases
> `@reviba/*` to source), and `pnpm e2e` needs a build (it drives the
> bundled CLI).

## 🔌 Plugin & Extensibility System

Reviba exports a public, stable plugin API from `@reviba/core` (`packages/core/src/plugin-api.ts`). Third parties can implement external static analyzers or custom report formatters without forking the repository.

For a complete working example, see [`examples/custom-analyzer-plugin/`](examples/custom-analyzer-plugin/).

### Step 1: Implement `AnalyzerPlugin`

```typescript
import type { Finding, AnalyzerPlugin, AnalyzerOptions } from '@reviba/core';

export class MyAnalyzer implements AnalyzerPlugin {
  public readonly name = 'my-analyzer';

  public supports(filePath: string): boolean {
    return filePath.endsWith('.rs'); // example: Rust analyzer
  }

  public async isAvailable(): Promise<boolean> {
    // Check if the CLI tool is installed on the host
    try {
      // run subprocess --version
      return true;
    } catch {
      return false;
    }
  }

  public async analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]> {
    const applicableFiles = files.filter(f => this.supports(f));
    if (applicableFiles.length === 0) return [];

    // Run analyzer subprocess and transform outputs to Finding[]
    return [];
  }
}
```

### Step 2: Register in `AnalyzerRegistry`

In `packages/analyzers/src/registry.ts`:

```typescript
import { MyAnalyzer } from './my-analyzer.js';

export class AnalyzerRegistry {
  constructor() {
    this.register(new SemgrepAnalyzer());
    this.register(new ESLintAnalyzer());
    this.register(new MyAnalyzer()); // Register here
  }
}
```

---

## 🌐 How to Add a New Language to AST Context Extractor

The AST Context Extractor (`packages/analyzers/src/ast-context.ts`) identifies enclosing functions, classes, and methods around changed diff lines so Claude sees full surrounding syntactic context.

### Step 1: Add Extractor Method

In `packages/analyzers/src/ast-context.ts`:

```typescript
private extractRustContext(
  filePath: string,
  content: string,
  changedRanges: Array<{ start: number; end: number }>
): EnclosingContext[] {
  // Parse functions: fn function_name(...)
  // Parse structs / impls: impl StructName { ... }
  // Match lines intersecting changedRanges
  return contexts;
}
```

### Step 2: Wire Extension Dispatch

In `ASTContextExtractor.extractContext()`:

```typescript
if (ext === '.rs') {
  return this.extractRustContext(filePath, content, changedRanges);
}
```

### Step 3: Add Unit Tests

Add a test case in `tests/ast-context.test.ts` asserting function/struct boundary detection.

---

## 🧪 Testing Guidelines

1. **Unit Tests**: Keep unit tests fast and deterministic in `tests/`. Mock network and LLM calls via `MockReviewClient`.
2. **Snapshot Tests**: Report formatting is validated in `tests/snapshots.test.ts`. If you intentionally change markdown/SARIF/HTML output, update snapshots with `pnpm vitest run -u`.
3. **Integration Tests**: `tests/integration.test.ts` executes the full pipeline against physical fixtures in `fixtures/vulnerable-app/`.
4. **Eval Harness** (`tests/eval/eval.test.ts`): labeled static precision/recall
   expectations for the fixtures (recall per rule, clean-file control,
   rule-count bound) run on every suite. Live model eval is gated behind
   `REVIBA_EVAL_LIVE=1` and spends real budget — keep its assertions loose
   (model variance) and its diffs tiny.
5. **E2E Smoke** (`pnpm e2e`, CI runs it post-build): drives the bundled CLI
   in a scratch repo (review → dismiss → suppressed), `--dry-run` only.
6. **Prompt changes**: bump `PROMPT_VERSION` in `packages/llm/src/prompts.ts`
   on ANY system-prompt or tool-schema change, then run the eval file and
   paste before/after recall in your PR. The version flows into
   `--stats`, history runs, and trends attribution automatically.
