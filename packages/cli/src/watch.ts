import * as fs from 'node:fs';
import * as path from 'node:path';

/** Directory segments that never trigger a watch rerun. */
const SKIP_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  'out',
  '.reviba',
]);

/** File extensions that never trigger a watch rerun. */
const SKIP_EXTENSIONS = new Set(['.log', '.tmp', '.swp', '.swo']);

/**
 * Decide whether a changed path should trigger a watch-mode rerun.
 * Skips dot-paths (`.git`, `.reviba/cache`, editor configs), build output,
 * dependency trees, temp files, and the review's own `--output` file
 * (prevents self-trigger loops).
 */
export function shouldWatchTrigger(
  workspaceDir: string,
  relPath: string,
  outputAbs?: string
): boolean {
  const norm = relPath.replace(/\\/g, '/');
  if (!norm || norm.includes('\0')) {
    return false;
  }
  if (outputAbs && path.resolve(workspaceDir, norm) === outputAbs) {
    return false;
  }
  for (const seg of norm.split('/')) {
    if (!seg || seg === '.' || seg === '..') {
      continue;
    }
    if (seg.startsWith('.') || SKIP_SEGMENTS.has(seg)) {
      return false;
    }
  }
  if (SKIP_EXTENSIONS.has(path.extname(norm).toLowerCase())) {
    return false;
  }
  return true;
}

export interface WorkspaceWatcher {
  close(): void;
}

/**
 * Watch a workspace for file changes. Uses recursive watching where the
 * platform supports it (Windows/macOS) and falls back to a top-level watch
 * on Linux.
 */
export function createWatcher(
  workspaceDir: string,
  outputAbs: string | undefined,
  onChange: () => void
): WorkspaceWatcher {
  const handler = (_event: string, filename: string | Buffer | null): void => {
    if (!filename) {
      return;
    }
    if (!shouldWatchTrigger(workspaceDir, filename.toString(), outputAbs)) {
      return;
    }
    onChange();
  };

  try {
    const watcher = fs.watch(workspaceDir, { recursive: true }, handler);
    return { close: () => watcher.close() };
  } catch {
    const watcher = fs.watch(workspaceDir, handler);
    return { close: () => watcher.close() };
  }
}
