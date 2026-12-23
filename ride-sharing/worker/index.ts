import { createApp } from "./app";

interface Env extends Record<string, unknown> {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const app = createApp();

/** Cloudflare Workers entry: /api/* is the ride API, everything else is the static app. */
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    return pathname.startsWith("/api/") ? app.fetch(request, env) : env.ASSETS.fetch(request);
  },
};
