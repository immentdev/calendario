import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  // PGlite + migrazioni per ogni test: su Windows l'avvio supera i 10s di default, e in parallelo peggio.
  test: { environment: "node", testTimeout: 120000, hookTimeout: 120000, maxWorkers: 2, setupFiles: ["./vitest.setup.ts"] },
});
