import { depsFromEnv, handle } from "./agent/app.js";

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    return handle(request, depsFromEnv(env));
  },
};
