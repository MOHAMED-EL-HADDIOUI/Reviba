import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface IntentSource {
  /** Explicit commit hash to take the message from (`--commit`). */
  commit?: string;
  /** PR title/body fetcher (wired to GitHubReviewer when `--pr` is used). */
  fetchPRMetadata?: () => Promise<{ title: string; body: string }>;
}

/**
 * Resolve the stated intent for `--intent-match`:
 *   1. explicit `--commit` message,
 *   2. `--pr` title + body,
 *   3. HEAD commit message (best effort — may describe the base, not the
 *      working-tree changes; the brief tells the model to only flag direct
 *      contradictions).
 * Returns undefined when nothing usable is found (caller skips the pass).
 */
export async function resolveIntentText(
  workspaceDir: string,
  source: IntentSource = {}
): Promise<string | undefined> {
  if (source.commit) {
    try {
      const { stdout } = await execFileAsync('git', ['log', '-1', '--pretty=%B', source.commit], {
        cwd: workspaceDir,
        timeout: 15000,
      });
      const msg = stdout.trim();
      return msg || undefined;
    } catch {
      return undefined;
    }
  }

  if (source.fetchPRMetadata) {
    try {
      const { title, body } = await source.fetchPRMetadata();
      const combined = `${title}\n\n${body}`.trim();
      return combined || undefined;
    } catch {
      return undefined;
    }
  }

  try {
    const { stdout } = await execFileAsync('git', ['log', '-1', '--pretty=%B', 'HEAD'], {
      cwd: workspaceDir,
      timeout: 15000,
    });
    const msg = stdout.trim();
    return msg || undefined;
  } catch {
    return undefined;
  }
}
