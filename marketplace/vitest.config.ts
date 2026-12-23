import { defineConfig } from "vitest/config";

// A local config stops vitest from walking up to the monorepo's own config.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
