import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/extension.ts"],
  format: ["cjs"],
  outDir: "dist",
  external: ["vscode"],
  noExternal: [/^@reviba\//],
  clean: true,
  sourcemap: true,
});
