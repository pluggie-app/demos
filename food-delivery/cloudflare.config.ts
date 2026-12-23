import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "burrow-food-delivery",
    compatibilityDate: "2026-12-01",
    entrypoint: "./web/src/worker.ts",
    env: {
      PLUGGIE_API_URL: bindings.text("https://pluggi.cipherox.com"),
      PLUGGIE_TOKEN: bindings.secret(),
    },
  },
});
