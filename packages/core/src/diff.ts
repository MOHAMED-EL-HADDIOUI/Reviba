import parseDiff from 'parse-diff';
import { simpleGit, SimpleGit } from 'simple-git';
import type { DiffHunk, FileDiff } from './types.js';

export interface GetDiffOptions {
  workspaceDir?: string;
  staged?: boolean;
  base?: string;
  head?: string;
  commit?: string;
  rawDiff?: string;
}

export function parseGitDiff(diffText: string): FileDiff[] {
  if (!diffText || !diffText.trim()) {
    return [];
  }

  const parsedFiles = parseDiff(diffText);
  const result: FileDiff[] = [];

  for (const file of parsedFiles) {
    const filePath = file.to || file.from;
    if (!filePath || filePath === '/dev/null') {
      continue;
    }

    // Clean git prefix a/ or b/ if present
    const cleanPath = filePath.replace(/^[ab]\//, '');

    const hunks: DiffHunk[] = [];
    const changedLineRanges: Array<{ start: number; end: number }> = [];

    for (const chunk of file.chunks) {
      const hunkLines: string[] = [];
      let minAddLine: number | null = null;
      let maxAddLine: number | null = null;

      for (const change of chunk.changes) {
        hunkLines.push(change.content);

        // Track lines added or modified in the new file
        if (change.type === 'add') {
          const lineNum = change.ln;
          if (lineNum !== undefined) {
            if (minAddLine === null || lineNum < minAddLine) {
              minAddLine = lineNum;
            }
            if (maxAddLine === null || lineNum > maxAddLine) {
              maxAddLine = lineNum;
            }
          }
        }
      }

      hunks.push({
        oldStart: chunk.oldStart,
        oldLines: chunk.oldLines,
        newStart: chunk.newStart,
        newLines: chunk.newLines,
        lines: hunkLines
      });

      if (minAddLine !== null && maxAddLine !== null) {
        changedLineRanges.push({
          start: minAddLine,
          end: maxAddLine
        });
      } else if (chunk.newLines > 0) {
        // Even for pure deletions or metadata, note the hunk range
        changedLineRanges.push({
          start: chunk.newStart,
          end: chunk.newStart + Math.max(chunk.newLines - 1, 0)
        });
      }
    }

    result.push({
      from: file.from?.replace(/^[ab]\//, ''),
      to: cleanPath,
      deleted: file.deleted,
      new: file.new,
      renamed: file.from !== file.to && !file.new && !file.deleted,
      hunks,
      changedLineRanges
    });
  }

  return result;
}

export async function extractGitDiff(options: GetDiffOptions = {}): Promise<{ diffText: string; files: FileDiff[] }> {
  if (options.rawDiff) {
    return {
      diffText: options.rawDiff,
      files: parseGitDiff(options.rawDiff)
    };
  }

  const git: SimpleGit = simpleGit({ baseDir: options.workspaceDir || process.cwd() });
  let diffText = '';

  if (options.commit) {
    diffText = await git.diff([`${options.commit}^!`, '-U3']);
  } else if (options.base) {
    const target = options.head ? `${options.base}...${options.head}` : `${options.base}...HEAD`;
    diffText = await git.diff([target, '-U3']);
  } else if (options.staged) {
    diffText = await git.diff(['--cached', '-U3']);
  } else {
    // Default: local unstaged diff, or if empty check staged
    diffText = await git.diff(['-U3']);
    if (!diffText.trim()) {
      diffText = await git.diff(['--cached', '-U3']);
    }
  }

  return {
    diffText,
    files: parseGitDiff(diffText)
  };
}
