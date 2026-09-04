// Copies built-in Semgrep rules next to the compiled output so the
// analyzer finds them at runtime no matter how the package is consumed
// (tsc dist, bundled CLI, or VS Code extension).
// Usage: node ./scripts/copy-rules.mjs [destDir]
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(pkgDir, 'rules');
const destDir = process.argv[2]
  ? path.resolve(pkgDir, process.argv[2])
  : path.join(pkgDir, 'dist', 'rules');

fs.mkdirSync(destDir, { recursive: true });
let copied = 0;
for (const entry of fs.readdirSync(srcDir)) {
  if (!entry.toLowerCase().endsWith('.yml') && !entry.toLowerCase().endsWith('.yaml')) {
    continue;
  }
  fs.copyFileSync(path.join(srcDir, entry), path.join(destDir, entry));
  copied++;
}
console.log(`[reviba] copied ${copied} rule file(s) to ${destDir}`);
