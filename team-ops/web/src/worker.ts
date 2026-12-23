import { handle } from "./app.js";

export default {
  fetch: (request: Request, env: Record<string, unknown>): Promise<Response> =>
    handle(request, env),
};
