import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';
import type { EnclosingContext } from '@reviba/core';

export class ASTContextExtractor {
  private maxContextLines: number;

  constructor(maxContextLines: number = 60) {
    this.maxContextLines = maxContextLines;
  }

  public extractContext(
    filePath: string,
    workspaceDir: string,
    changedLineRanges: Array<{ start: number; end: number }>
  ): EnclosingContext[] {
    const fullPath = path.isAbsolute(filePath) ? filePath : path.join(workspaceDir, filePath);
    if (!fs.existsSync(fullPath)) {
      return [];
    }

    let fileContent: string;
    try {
      fileContent = fs.readFileSync(fullPath, 'utf-8');
    } catch {
      return [];
    }

    const ext = path.extname(filePath).toLowerCase();
    const isJsTs = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);
    const isPython = ext === '.py';

    const contexts: EnclosingContext[] = [];

    for (const range of changedLineRanges) {
      if (isJsTs) {
        const ctx = this.extractJsTsContext(filePath, fileContent, range.start, range.end);
        if (ctx) contexts.push(ctx);
      } else if (isPython) {
        const ctx = this.extractPythonContext(filePath, fileContent, range.start, range.end);
        if (ctx) contexts.push(ctx);
      } else {
        const ctx = this.extractWindowContext(filePath, fileContent, range.start, range.end);
        if (ctx) contexts.push(ctx);
      }
    }

    return this.deduplicateContexts(contexts);
  }

  private extractJsTsContext(
    filePath: string,
    sourceText: string,
    startLine: number,
    endLine: number
  ): EnclosingContext | null {
    const sourceFile = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.Latest,
      true
    );

    let bestNode: ts.Node | null = null;
    let bestKind: EnclosingContext['kind'] = 'block';
    let bestName: string | undefined;

    const walk = (node: ts.Node) => {
      const { line: nodeStartLine } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      const { line: nodeEndLine } = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
      // 1-indexed
      const actualStart = nodeStartLine + 1;
      const actualEnd = nodeEndLine + 1;

      // Check if this node encompasses the changed range
      if (actualStart <= startLine && actualEnd >= endLine) {
        let matchedKind: EnclosingContext['kind'] | null = null;
        let name: string | undefined;

        if (ts.isFunctionDeclaration(node)) {
          matchedKind = 'function';
          name = node.name?.text;
        } else if (ts.isMethodDeclaration(node)) {
          matchedKind = 'method';
          name = node.name.getText(sourceFile);
        } else if (ts.isClassDeclaration(node)) {
          matchedKind = 'class';
          name = node.name?.text;
        } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
          matchedKind = 'function';
          if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
            name = node.parent.name.text;
          }
        }

        if (matchedKind) {
          bestNode = node;
          bestKind = matchedKind;
          bestName = name;
        }

        // Search deeper for more specific child enclosing construct
        ts.forEachChild(node, walk);
      }
    };

    walk(sourceFile);

    if (bestNode) {
      const { line: nodeStart } = sourceFile.getLineAndCharacterOfPosition((bestNode as ts.Node).getStart(sourceFile));
      const { line: nodeEnd } = sourceFile.getLineAndCharacterOfPosition((bestNode as ts.Node).getEnd());
      const s = nodeStart + 1;
      const e = nodeEnd + 1;

      const lines = sourceText.split(/\r?\n/);
      // Bound by maxContextLines if too long
      const actualEndLine = Math.min(e, s + this.maxContextLines);
      const snippet = lines.slice(s - 1, actualEndLine).join('\n');

      return {
        file: filePath,
        name: bestName,
        kind: bestKind,
        startLine: s,
        endLine: actualEndLine,
        content: snippet
      };
    }

    return this.extractWindowContext(filePath, sourceText, startLine, endLine);
  }

  private extractPythonContext(
    filePath: string,
    sourceText: string,
    startLine: number,
    endLine: number
  ): EnclosingContext | null {
    const lines = sourceText.split(/\r?\n/);
    const targetIdx = startLine - 1;

    let enclosingDefLine = -1;
    let defName = '';
    let defKind: EnclosingContext['kind'] = 'function';
    let baseIndent = 0;

    // Search backwards for `def ` or `class `
    for (let i = targetIdx; i >= 0; i--) {
      const line = lines[i];
      const match = line.match(/^(\s*)(def|class)\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (match) {
        enclosingDefLine = i + 1;
        baseIndent = match[1].length;
        defKind = match[2] === 'class' ? 'class' : 'function';
        defName = match[3];
        break;
      }
    }

    if (enclosingDefLine > 0) {
      let endIdx = Math.min(lines.length, enclosingDefLine + this.maxContextLines);
      // Scan forward until indent drops back to or below baseIndent
      for (let j = enclosingDefLine; j < lines.length; j++) {
        const line = lines[j];
        if (line.trim().length === 0 || line.trim().startsWith('#')) continue;
        const currentIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
        if (currentIndent <= baseIndent) {
          endIdx = j;
          break;
        }
      }

      const snippet = lines.slice(enclosingDefLine - 1, endIdx).join('\n');
      return {
        file: filePath,
        name: defName,
        kind: defKind,
        startLine: enclosingDefLine,
        endLine: endIdx,
        content: snippet
      };
    }

    return this.extractWindowContext(filePath, sourceText, startLine, endLine);
  }

  private extractWindowContext(
    filePath: string,
    sourceText: string,
    startLine: number,
    endLine: number
  ): EnclosingContext {
    const lines = sourceText.split(/\r?\n/);
    const margin = 15;
    const s = Math.max(1, startLine - margin);
    const e = Math.min(lines.length, endLine + margin);
    const snippet = lines.slice(s - 1, e).join('\n');

    return {
      file: filePath,
      kind: 'file',
      startLine: s,
      endLine: e,
      content: snippet
    };
  }

  private deduplicateContexts(contexts: EnclosingContext[]): EnclosingContext[] {
    const result: EnclosingContext[] = [];

    for (const ctx of contexts) {
      const existing = result.find(
        (c) => c.file === ctx.file && c.startLine === ctx.startLine && c.endLine === ctx.endLine
      );
      if (!existing) {
        result.push(ctx);
      }
    }

    return result;
  }
}
