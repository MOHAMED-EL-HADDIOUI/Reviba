import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  type Finding,
  type Severity,
  type Category,
  computeFindingHash
} from '@reviba/core';
import type { AnalyzerPlugin, AnalyzerOptions } from './types.js';

const execFileAsync = promisify(execFile);

/**
 * Collect user-supplied Semgrep rules from `<workspace>/.reviba/rules/`.
 * Any `*.yml` / `*.yaml` file directly inside that directory is passed to
 * Semgrep as an additional `--config`. Returns absolute paths, sorted for
 * deterministic CLI invocations. Missing dir → empty list (no error).
 */
export function collectCustomRuleFiles(workspaceDir: string): string[] {
  const rulesDir = path.join(workspaceDir, '.reviba', 'rules');
  let entries: string[];
  try {
    entries = fs.readdirSync(rulesDir);
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.toLowerCase().endsWith('.yml') || e.toLowerCase().endsWith('.yaml'))
    .map((e) => path.join(rulesDir, e))
    .filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

interface SemgrepResult {
  check_id: string;
  path: string;
  start: { line: number; col: number };
  end: { line: number; col: number };
  extra: {
    message: string;
    severity: 'ERROR' | 'WARNING' | 'INFO';
    lines?: string;
    metadata?: {
      category?: string;
      cwe?: string[] | string;
      confidence?: string;
      fix?: string;
    };
  };
}

interface SemgrepOutput {
  results: SemgrepResult[];
  errors: unknown[];
}

export class SemgrepAnalyzer implements AnalyzerPlugin {
  public readonly name = 'semgrep';
  private cachedAvailability: boolean | null = null;

  public supports(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return [
      '.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.java', '.rs',
      '.rb', '.php', '.c', '.cpp', '.cs', '.json', '.yaml', '.yml'
    ].includes(ext);
  }

  public async isAvailable(): Promise<boolean> {
    if (this.cachedAvailability !== null) {
      return this.cachedAvailability;
    }
    try {
      await execFileAsync('semgrep', ['--version'], { timeout: 15000 });
      this.cachedAvailability = true;
    } catch {
      this.cachedAvailability = false;
    }
    return this.cachedAvailability;
  }

  public async analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]> {
    const applicableFiles = files.filter((f) => this.supports(f));
    if (applicableFiles.length === 0) {
      return [];
    }

    const available = await this.isAvailable();
    if (!available) {
      return [];
    }

    const userRules = (options.config as { config?: string[] } | undefined)?.config || [];
    const args: string[] = ['--json', '--metrics=off', '--disable-version-check'];

    // Locate built-in rules file. Layouts differ by consumer:
    //   src tree / tsc output  →  <pkg>/rules/security.yaml  ("../rules")
    //   bundled CLI / VS Code  →  <pkg>/dist/rules/security.yaml  ("./rules")
    const currentFile = fileURLToPath(import.meta.url);
    const here = path.dirname(currentFile);
    const candidates = [
      path.resolve(here, '../rules/security.yaml'),
      path.resolve(here, './rules/security.yaml'),
    ];
    const builtInRulesPath = candidates.find((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });

    if (builtInRulesPath) {
      args.push('--config', builtInRulesPath);
    } else {
      // Never degrade silently: without built-in rules the analyzer would
      // report nothing while looking healthy.
      console.warn(
        `[Reviba] Built-in Semgrep rules not found (tried ${candidates.join(', ')}). ` +
        `Rebuild the package so rules ship next to the compiled output.`
      );
    }

    for (const cfg of userRules) {
      args.push('--config', cfg);
    }

    // Project-local custom rules: .reviba/rules/*.yml|yaml
    for (const customRule of collectCustomRuleFiles(options.workspaceDir)) {
      args.push('--config', customRule);
    }

    args.push(...applicableFiles);

    try {
      // Generous default: semgrep cold starts (engine init, rule parsing)
      // can exceed a minute on loaded machines; a false negative from a
      // tripped timeout is worse than a slow success. Configurable per run.
      const timeout = options.timeoutMs ?? 120000;
      const { stdout } = await execFileAsync('semgrep', args, {
        cwd: options.workspaceDir,
        maxBuffer: 20 * 1024 * 1024,
        timeout
      });

      const parsed: SemgrepOutput = JSON.parse(stdout);
      return this.transformResults(parsed.results || [], options);
    } catch (err: unknown) {
      // Semgrep returns non-zero exit codes if findings are present or on error
      if (err && typeof err === 'object' && 'stdout' in err && typeof (err as { stdout: string }).stdout === 'string') {
        try {
          const parsed: SemgrepOutput = JSON.parse((err as { stdout: string }).stdout);
          return this.transformResults(parsed.results || [], options);
        } catch {
          // stdout was not valid json
        }
      }
      return [];
    }
  }

  private transformResults(results: SemgrepResult[], options: AnalyzerOptions): Finding[] {
    const findings: Finding[] = [];

    for (const res of results) {
      const normalizedPath = res.path.replace(/\\/g, '/');
      const startLine = res.start.line;
      const endLine = res.end.line;

      // Filter by changed line ranges if diff filters are supplied
      if (options.fileLineFilters && options.fileLineFilters.has(normalizedPath)) {
        const ranges = options.fileLineFilters.get(normalizedPath)!;
        const overlaps = ranges.some(
          (range) => Math.max(startLine, range.start) <= Math.min(endLine, range.end)
        );
        if (!overlaps) {
          continue;
        }
      }

      const severity = this.mapSeverity(res.extra.severity);
      const category = this.mapCategory(res.check_id, res.extra.metadata?.category);
      const confidence = this.mapConfidence(res.extra.metadata?.confidence);
      const id = computeFindingHash(normalizedPath, startLine, category, res.check_id);

      findings.push({
        id,
        file: normalizedPath,
        line_start: startLine,
        line_end: endLine,
        severity,
        category,
        title: this.formatTitle(res.check_id, res.extra.message),
        explanation: res.extra.message,
        suggested_fix: res.extra.metadata?.fix,
        confidence,
        source: 'semgrep',
        rule_id: res.check_id,
        code_snippet: res.extra.lines,
        status: 'active'
      });
    }

    return findings;
  }

  private mapSeverity(semgrepSeverity: string): Severity {
    switch (semgrepSeverity?.toUpperCase()) {
      case 'ERROR':
        return 'critical';
      case 'WARNING':
        return 'warning';
      default:
        return 'suggestion';
    }
  }

  private mapCategory(checkId: string, explicitCat?: string): Category {
    const raw = `${checkId} ${explicitCat || ''}`.toLowerCase();
    if (raw.includes('security') || raw.includes('cwe') || raw.includes('owasp') || raw.includes('injection') || raw.includes('auth')) {
      return 'security';
    }
    if (raw.includes('perf') || raw.includes('performance') || raw.includes('slow') || raw.includes('leak')) {
      return 'performance';
    }
    if (raw.includes('style') || raw.includes('formatting') || raw.includes('naming')) {
      return 'style';
    }
    if (raw.includes('maintain') || raw.includes('complexity') || raw.includes('deprecat')) {
      return 'maintainability';
    }
    return 'bug';
  }

  private mapConfidence(confStr?: string): number {
    switch (confStr?.toUpperCase()) {
      case 'HIGH':
        return 0.95;
      case 'MEDIUM':
        return 0.8;
      case 'LOW':
        return 0.6;
      default:
        return 0.85;
    }
  }

  private formatTitle(checkId: string, message: string): string {
    const parts = checkId.split('.');
    const shortRule = parts[parts.length - 1]
      ?.replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());

    const firstSentence = message.split(/[.\n]/)[0]?.trim();
    if (firstSentence && firstSentence.length < 80) {
      return firstSentence;
    }
    return shortRule || 'Static Analysis Finding';
  }
}
