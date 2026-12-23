import { bindings, defineConfig } from "cf/config";

import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "team-ops",
    compatibilityDate: "2026-08-01",
    entrypoint,
    env: { PLUGGIE_API_URL: bindings.text("https://pluggi.cipherox.com") },
  },
});
