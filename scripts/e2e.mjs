// End-to-end smoke test for the BUILT CLI (not vitest — run after build).
// Usage: pnpm e2e   (CI runs it post-build; needs semgrep on PATH)
// Scenarios (all --dry-run, no API keys, no network):
//   1. review flags a known secret fixture and records history
//   2. dismiss suppresses it on re-run
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages', 'cli', 'dist', 'index.js');

function fail(message) {
  console.error(`[e2e] FAIL: ${message}`);
  process.exit(1);
}

function run(args, cwd, extraEnv = {}) {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      timeout: 180000,
      encoding: 'utf-8',
      env: {
        ...process.env,
        ...extraEnv,
        // Force dry-run determinism: no provider keys visible to the CLI.
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_AUTH_TOKEN: '',
        OPENAI_API_KEY: '',
        NVIDIA_API_KEY: '',
        GOOGLE_API_KEY: '',
        REVIBA_API_KEY: '',
      },
    });
    return out;
  } catch (err) {
    fail(`command "reviba ${args.join(' ')}" exited ${err.status}\n${err.stdout || ''}\n${err.stderr || ''}`);
  }
}

function git(args, cwd) {
  execFileSync('git', args, {
    cwd,
    timeout: 60000,
    stdio: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'e2e',
      GIT_AUTHOR_EMAIL: 'e2e@reviba.dev',
      GIT_COMMITTER_NAME: 'e2e',
      GIT_COMMITTER_EMAIL: 'e2e@reviba.dev',
    },
  });
}

if (!fs.existsSync(CLI)) {
  fail(`built CLI not found at ${CLI} — run "pnpm run build" first.`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-e2e-'));
try {
  git(['init', '-b', 'main'], dir);
  fs.writeFileSync(path.join(dir, 'app.js'), 'const ok = 1;\nmodule.exports = { ok };\n');
  git(['add', '.'], dir);
  git(['commit', '-m', 'init'], dir);
  fs.writeFileSync(
    path.join(dir, 'app.js'),
    'const ok = 1;\nconst LEAKED_FIXTURE_SECRET = "eeeeeeeeeeeeeeee";\nmodule.exports = { ok };\n'
  );

  // Scenario 1: review flags the secret and records history.
  // (--no-fail-on-critical: a CRITICAL finding must not fail the harness.)
  const first = run(['review', '--dry-run', '--no-cache', '--quiet', '--no-fail-on-critical'], dir);
  const idMatch = first.match(/[0-9a-f]{16}/);
  if (!idMatch) {
    fail(`expected a finding ID in review output, got:\n${first}`);
  }
  const findingId = idMatch[0];
  console.log(`[e2e] scenario 1 OK: finding ${findingId} reported`);

  const historyFile = path.join(dir, '.reviba', 'history.jsonl');
  if (!fs.existsSync(historyFile)) {
    fail('expected .reviba/history.jsonl to be recorded');
  }

  // Scenario 2: dismiss suppresses it on re-run.
  run(['dismiss', findingId, '--reason', 'e2e accepted risk'], dir);
  const second = run(['review', '--dry-run', '--no-cache', '--quiet', '--no-fail-on-critical'], dir);
  if (second.includes(findingId)) {
    fail(`dismissed finding ${findingId} reappeared:\n${second}`);
  }
  console.log('[e2e] scenario 2 OK: dismissal suppresses re-report');

  console.log('[e2e] ALL SCENARIOS PASSED');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
