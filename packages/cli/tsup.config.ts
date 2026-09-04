import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/init.ts', 'src/doctor.ts', 'src/feedback.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
  banner: {
    js: `import { createRequire as __createRequire } from 'node:module';
import { fileURLToPath as __fileURLToPath } from 'node:url';
import { dirname as __pathDirname } from 'node:path';
const require = __createRequire(import.meta.url);
const __filename = __fileURLToPath(import.meta.url);
const __dirname = __pathDirname(__filename);`
  },
  noExternal: [/.*/]
});
