import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "loomhaven",
    compatibilityDate: "2026-06-01",
    entrypoint: "src/worker.ts",
    assets: {
      runWorkerFirst: ["/api/*", "/jobs/*"],
    },
    env: {
      PLUGGIE_API_URL: bindings.text("https://pluggi.cipherox.com"),
      PLUGGIE_PROJECT: bindings.text("3db6e9e9-a70f-4c69-acce-6bdcba456646"),
      ASSETS: bindings.assets(),
    },
  },
});
