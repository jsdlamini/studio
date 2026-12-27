import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    include: ["**/*.test.ts"],
    // The database tests share one schema and each runs `ensureMigrated()`;
    // run files one at a time so parallel workers never collide on
    // CREATE TYPE/TABLE in the Postgres system catalog.
    fileParallelism: false,
  },
});
