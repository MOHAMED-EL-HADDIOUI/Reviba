import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import pc from 'picocolors';
import { loadConfig, validateConfig } from '@reviba/core';
import { UniversalReviewClient } from '@reviba/llm';

const execFileAsync = promisify(execFile);

interface CheckResult {
  title: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export async function runDoctor(workspaceDir: string = process.cwd()): Promise<boolean> {
  console.log(pc.bold(pc.cyan('\n🩺 Running Reviba Environment Diagnostic (Doctor)\n')));

  const checks: CheckResult[] = [];

  // 1. Node.js Version Check
  const nodeVersion = process.version;
  const major = parseInt(nodeVersion.replace(/^v/, '').split('.')[0], 10);
  if (major >= 20) {
    checks.push({
      title: 'Node.js Runtime',
      status: 'pass',
      detail: `${nodeVersion} (meets >= 20.0.0 requirement)`
    });
  } else {
    checks.push({
      title: 'Node.js Runtime',
      status: 'fail',
      detail: `${nodeVersion} (Node.js 20 or higher is required)`
    });
  }

  // 2. Git Repository & Binary Check
  try {
    const { stdout: gitVer } = await execFileAsync('git', ['--version']);
    const { stdout: isGitRepo } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: workspaceDir
    });

    if (isGitRepo.trim() === 'true') {
      checks.push({
        title: 'Git Repository',
        status: 'pass',
        detail: `Valid repository detected (${gitVer.trim()})`
      });
    } else {
      checks.push({
        title: 'Git Repository',
        status: 'fail',
        detail: 'Current directory is not inside a git work tree'
      });
    }
  } catch (err) {
    checks.push({
      title: 'Git Repository',
      status: 'fail',
      detail: `Git binary check failed: ${(err as Error).message}`
    });
  }

  // 3. Semgrep Static Analyzer Check
  try {
    const { stdout: semgrepVer } = await execFileAsync('semgrep', ['--version'], { timeout: 10000 });
    checks.push({
      title: 'Semgrep Analyzer',
      status: 'pass',
      detail: `Available (v${semgrepVer.trim()})`
    });
  } catch {
    checks.push({
      title: 'Semgrep Analyzer',
      status: 'warn',
      detail: 'Semgrep CLI not detected in PATH. Install via "pip install semgrep" or brew.'
    });
  }

  // 4. ESLint Analyzer Check
  try {
    const dynamicImport = new Function('specifier', 'return import(specifier)');
    await dynamicImport('eslint');
    checks.push({
      title: 'ESLint Analyzer',
      status: 'pass',
      detail: 'ESLint package resolvable for JS/TS static checks'
    });
  } catch {
    checks.push({
      title: 'ESLint Analyzer',
      status: 'warn',
      detail: 'ESLint not installed in current workspace (optional for JS/TS projects)'
    });
  }

  // 5. AI Provider API Key (user picks ONE: Anthropic, OpenAI, NVIDIA NIM,
  //    Google AI, or a custom OpenAI-compatible endpoint)
  const providerKeys: Array<{ provider: string; envVar: string; value?: string }> = [
    { provider: 'Anthropic (Claude)', envVar: 'ANTHROPIC_API_KEY', value: process.env.ANTHROPIC_API_KEY },
    { provider: 'Anthropic-compatible gateway', envVar: 'ANTHROPIC_AUTH_TOKEN', value: process.env.ANTHROPIC_AUTH_TOKEN },
    { provider: 'OpenAI (GPT)', envVar: 'OPENAI_API_KEY', value: process.env.OPENAI_API_KEY },
    { provider: 'NVIDIA NIM', envVar: 'NVIDIA_API_KEY', value: process.env.NVIDIA_API_KEY },
    { provider: 'Google AI (Gemini)', envVar: 'GOOGLE_API_KEY', value: process.env.GOOGLE_API_KEY },
    { provider: 'Custom (OpenAI-compatible)', envVar: 'REVIBA_API_KEY', value: process.env.REVIBA_API_KEY },
  ];
  const configured = providerKeys.filter((k) => Boolean(k.value));
  if (configured.length > 0) {
    const names = configured.map((k) => k.provider).join(', ');
    // Deliberately show variable names only — never key content, not even
    // masked prefixes. Doctor output is routinely pasted into issues/logs.
    checks.push({
      title: 'AI Provider API Key',
      status: 'pass',
      detail: `Configured provider(s): ${names} via ${configured.map((k) => k.envVar).join(', ')}`
    });
    if (configured.some((k) => k.envVar === 'REVIBA_API_KEY') && !process.env.REVIBA_BASE_URL) {
      checks.push({
        title: 'Custom Provider Base URL',
        status: 'warn',
        detail: 'REVIBA_API_KEY is set but REVIBA_BASE_URL is missing (required for custom OpenAI-compatible endpoints).'
      });
    }
    // Resolved runtime: what `reviba review` will actually use (config file >
    // REVIBA_MODEL/MODEL env > preset/provider default).
    try {
      const config = loadConfig(workspaceDir);
      const resolved = new UniversalReviewClient({
        provider: config.provider as 'anthropic' | 'openai' | 'nvidia' | 'google' | 'custom' | undefined,
        model: config.model,
        baseUrl: config.baseUrl,
        batchTokenLimit: config.batchTokenLimit,
      }).describe();
      checks.push({
        title: 'Resolved AI Runtime',
        status: 'pass',
        detail: `provider=${resolved.provider} model=${resolved.model} baseUrl=${resolved.baseUrl}`
      });
    } catch (err) {
      checks.push({
        title: 'Resolved AI Runtime',
        status: 'warn',
        detail: `Could not resolve provider runtime: ${(err as Error).message}`
      });
    }
  } else {
    checks.push({
      title: 'AI Provider API Key',
      status: 'warn',
      detail: 'Not set. Set ONE of ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN (+ ANTHROPIC_BASE_URL for gateways), OPENAI_API_KEY, NVIDIA_API_KEY, GOOGLE_API_KEY, or REVIBA_API_KEY (+ REVIBA_BASE_URL). Reviba will run in offline dry-run / static verification mode.'
    });
  }

  // 6. Directory Permissions & Cache Check
  const revibaDir = path.join(workspaceDir, '.reviba');
  const cacheDir = path.join(revibaDir, 'cache');
  try {
    if (!fs.existsSync(cacheDir)) {
      fs.mkdirSync(cacheDir, { recursive: true });
    }
    const testFile = path.join(cacheDir, '.write-test');
    fs.writeFileSync(testFile, 'ok', 'utf-8');
    fs.rmSync(testFile, { force: true });

    checks.push({
      title: 'Cache & State Storage',
      status: 'pass',
      detail: 'Read/write access verified for .reviba/cache/'
    });
  } catch (err) {
    checks.push({
      title: 'Cache & State Storage',
      status: 'fail',
      detail: `Permission error accessing .reviba: ${(err as Error).message}`
    });
  }

  // 7. Config File Schema Validation
  const configPath = path.join(workspaceDir, 'reviba.config.json');
  if (fs.existsSync(configPath)) {
    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const validation = validateConfig(parsed);
      if (validation.valid) {
        checks.push({
          title: 'reviba.config.json',
          status: 'pass',
          detail: 'Configuration syntax & schema are valid'
        });
      } else {
        checks.push({
          title: 'reviba.config.json',
          status: 'fail',
          detail: `Schema errors: ${validation.errors?.join(', ')}`
        });
      }
    } catch (err) {
      checks.push({
        title: 'reviba.config.json',
        status: 'fail',
        detail: `JSON syntax error: ${(err as Error).message}`
      });
    }
  } else {
    checks.push({
      title: 'reviba.config.json',
      status: 'pass',
      detail: 'Using sensible built-in defaults (run "reviba init" to customize)'
    });
  }

  // Print Results
  let allPassed = true;
  for (const c of checks) {
    if (c.status === 'pass') {
      console.log(`  ${pc.green('✔')} ${pc.bold(c.title)}: ${pc.dim(c.detail)}`);
    } else if (c.status === 'warn') {
      console.log(`  ${pc.yellow('⚠')} ${pc.bold(c.title)}: ${pc.yellow(c.detail)}`);
    } else {
      console.log(`  ${pc.red('✖')} ${pc.bold(c.title)}: ${pc.red(c.detail)}`);
      allPassed = false;
    }
  }

  console.log('');
  if (allPassed) {
    console.log(pc.bold(pc.green('🎉 All core diagnostics passed! Reviba is ready for code review.\n')));
  } else {
    console.log(pc.bold(pc.yellow('⚠ Some diagnostic checks failed. Please address the issues highlighted above.\n')));
  }

  return allPassed;
}
