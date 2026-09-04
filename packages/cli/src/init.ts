import * as fs from 'node:fs';
import * as path from 'node:path';
import pc from 'picocolors';

export interface InitOptions {
  yes?: boolean;
  force?: boolean;
  workflow?: boolean;
}

const DEFAULT_CONFIG_CONTENT = `{
  "$schema": "https://raw.githubusercontent.com/reviba/reviba/main/schema.json",
  "minSeverity": "suggestion",
  "confidenceThreshold": 0.6,
  "failOnSeverity": "critical",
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
  "severityOverrides": {},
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
    "**/build/**",
    "**/.git/**",
    "**/*.min.js",
    "**/package-lock.json",
    "**/pnpm-lock.yaml",
    "**/yarn.lock"
  ]
}
`;

const DEFAULT_IGNORE_CONTENT = `# Reviba Ignore Rules (.reviba/ignore)
# Files and directories listed here will be skipped from code review

node_modules/
dist/
build/
coverage/
.next/
.turbo/
*.min.js
*.bundle.js
*.lock
pnpm-lock.yaml
package-lock.json
yarn.lock
`;

const DEFAULT_WORKFLOW_CONTENT = `name: Reviba Code Review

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
            # Not on npm yet — install from source (replace with your fork if needed)
            corepack enable
            git clone --depth 1 https://github.com/reviba/reviba.git /tmp/reviba
            cd /tmp/reviba
            pnpm install --frozen-lockfile=false
            pnpm run build
            npm link ./packages/cli
          fi

      - name: Run Reviba Review
        env:
          # Pick ONE provider key: Anthropic Claude, OpenAI GPT, NVIDIA NIM,
          # Google Gemini, or REVIBA_API_KEY + REVIBA_BASE_URL for any
          # OpenAI-compatible endpoint (Ollama, vLLM, Together AI, ...).
          ANTHROPIC_API_KEY: \${{ secrets.ANTHROPIC_API_KEY }}
          OPENAI_API_KEY: \${{ secrets.OPENAI_API_KEY }}
          NVIDIA_API_KEY: \${{ secrets.NVIDIA_API_KEY }}
          GOOGLE_API_KEY: \${{ secrets.GOOGLE_API_KEY }}
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          reviba review \\
            --pr \${{ github.event.pull_request.number }} \\
            --format sarif --output reviba.sarif \\
            --redact \\
            --stats

      - name: Upload SARIF to code scanning
        uses: github/codeql-action/upload-sarif@6f5948dfacef28e207b48d0905cf90c03365536d # v3
        with:
          sarif_file: reviba.sarif
          category: reviba
`;

export function runInit(options: InitOptions = {}, workspaceDir: string = process.cwd()): void {
  console.log(pc.bold(pc.cyan('\n⚡ Initializing Reviba Code Review Assistant\n')));

  const configPath = path.join(workspaceDir, 'reviba.config.json');
  const ignoreDir = path.join(workspaceDir, '.reviba');
  const ignorePath = path.join(ignoreDir, 'ignore');
  const workflowDir = path.join(workspaceDir, '.github', 'workflows');
  const workflowPath = path.join(workflowDir, 'reviba.yml');

  // 1. Create reviba.config.json
  if (fs.existsSync(configPath) && !options.force) {
    console.log(pc.yellow(`ℹ Existing configuration found at reviba.config.json (use --force to overwrite)`));
  } else {
    fs.writeFileSync(configPath, DEFAULT_CONFIG_CONTENT, 'utf-8');
    console.log(pc.green(`✔ Created reviba.config.json`));
  }

  // 2. Create .reviba/ignore
  if (!fs.existsSync(ignoreDir)) {
    fs.mkdirSync(ignoreDir, { recursive: true });
  }

  if (fs.existsSync(ignorePath) && !options.force) {
    console.log(pc.yellow(`ℹ Existing ignore file found at .reviba/ignore (use --force to overwrite)`));
  } else {
    fs.writeFileSync(ignorePath, DEFAULT_IGNORE_CONTENT, 'utf-8');
    console.log(pc.green(`✔ Created .reviba/ignore`));
  }

  // 3. Create .github/workflows/reviba.yml
  if (options.workflow !== false) {
    if (!fs.existsSync(workflowDir)) {
      fs.mkdirSync(workflowDir, { recursive: true });
    }

    if (fs.existsSync(workflowPath) && !options.force) {
      console.log(pc.yellow(`ℹ Existing workflow found at .github/workflows/reviba.yml (use --force to overwrite)`));
    } else {
      fs.writeFileSync(workflowPath, DEFAULT_WORKFLOW_CONTENT, 'utf-8');
      console.log(pc.green(`✔ Created GitHub Actions workflow at .github/workflows/reviba.yml`));
    }
  }

  console.log(pc.bold(pc.green('\n🎉 Reviba successfully initialized!')));
  console.log(pc.dim('Next steps:'));
  console.log(pc.dim('  1. Set ONE provider API key: ANTHROPIC_API_KEY, OPENAI_API_KEY, NVIDIA_API_KEY,'));
  console.log(pc.dim('     GOOGLE_API_KEY, or REVIBA_API_KEY + REVIBA_BASE_URL for any OpenAI-compatible endpoint.'));
  console.log(pc.dim('  2. Run a review on current git changes with: reviba review --stats'));
  console.log(pc.dim('  3. In GitHub Settings, add your provider key to Repository Secrets.\n'));
}
