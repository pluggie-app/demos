import { defineConfig } from "vitest/config";

// Its own config, so the monorepo root's is never picked up; the demo is also published alone.
export default defineConfig({ test: { include: ["test/**/*.test.ts", "web/test/**/*.test.ts"] } });
