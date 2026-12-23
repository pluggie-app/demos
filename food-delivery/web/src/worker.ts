import { createApp } from "./app";

/** Cloudflare Worker entry. `web/public` is served by the assets binding; only `/api/*` reaches this code. */
const app = createApp({ page: "" });

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    return app.fetch(request, env);
  },
};
