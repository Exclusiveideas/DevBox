import react from "@vitejs/plugin-react";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

const pyodide = JSON.parse(readFileSync("node_modules/pyodide/package.json", "utf8")).version as string;

export default defineConfig({
  root: "web",
  plugins: [
    react(),
    {
      name: "python", // Python is 12 MB, so it stays beside the pages and loads when someone runs it.
      writeBundle() {
        const to = `web/dist/python/${pyodide}`;
        mkdirSync(to, { recursive: true });
        for (const file of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"])
          cpSync(join("node_modules/pyodide", file), join(to, file));
      },
    },
  ],
  define: { PYTHON: JSON.stringify(pyodide) },
  // One file, because it runs from a copy that has no address to find others by.
  worker: { format: "es", rolldownOptions: { output: { codeSplitting: false } } },
  build: {
    outDir: "dist", emptyOutDir: true, target: "es2023", assetsInlineLimit: 0,
    rolldownOptions: { input: { index: "web/index.html", box: "web/box.html" } },
  },
  test: { root: ".", include: ["test/**/*.test.ts"] },
});
