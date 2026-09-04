import * as path from 'node:path';
import { defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources so `pnpm test`
// works on a fresh clone with no `dist/` built yet. Production bundles
// and typechecking still use the compiled output.
export default defineConfig({
  resolve: {
    alias: [
      { find: '@reviba/core', replacement: path.resolve(__dirname, 'packages/core/src/index.ts') },
      { find: '@reviba/analyzers', replacement: path.resolve(__dirname, 'packages/analyzers/src/index.ts') },
      { find: '@reviba/llm', replacement: path.resolve(__dirname, 'packages/llm/src/index.ts') },
      { find: '@reviba/report', replacement: path.resolve(__dirname, 'packages/report/src/index.ts') },
      { find: '@reviba/github', replacement: path.resolve(__dirname, 'packages/github/src/index.ts') },
    ],
  },
});
