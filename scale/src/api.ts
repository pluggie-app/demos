import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

export type Method = "GET" | "POST" | "PUT" | "DELETE";

export class ApiError extends Error {
  constructor(
    readonly call: string,
    readonly status: number,
    detail: string,
  ) {
    super(`${call} answered ${status}: ${detail}`);
  }
}

export interface Answer<T> {
  data: T;
  /** How long the answered try took, without any wait the gateway asked for. */
  ms: number;
}

export interface Api {
  call<S extends z.ZodType>(
    method: Method,
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<Answer<z.infer<S>>>;
  /** How many times the gateway asked the demo to slow down. */
  waits(): number;
}

export interface ApiDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
}

const MAX_WAITS_PER_CALL = 60;

/** Calls Scale over the public API, and waits as long as the gateway asks when it answers 429. */
export function scaleApi(
  scaleUrl: string,
  key: string,
  deps: ApiDeps = { fetch, sleep, now: () => performance.now() },
): Api {
  let waits = 0;
  return {
    waits: () => waits,
    async call(method, path, schema, body) {
      const request = {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      };
      for (let tries = 0; ; tries++) {
        const sent = deps.now();
        const res = await deps.fetch(scaleUrl + path, request);
        const text = await res.text();
        const ms = deps.now() - sent;
        if (res.status === 429 && tries < MAX_WAITS_PER_CALL) {
          waits++;
          await deps.sleep(
            1000 * z.coerce.number().min(0).catch(1).parse(res.headers.get("retry-after")),
          );
          continue;
        }
        if (!res.ok) throw new ApiError(`${method} ${path}`, res.status, text.slice(0, 300));
        return { data: schema.parse(JSON.parse(text)), ms };
      }
    },
  };
}

/** The same API until `signal` aborts; after that every new call throws. */
export function stoppable(api: Api, signal: AbortSignal): Api {
  return {
    waits: () => api.waits(),
    call(method, path, schema, body) {
      signal.throwIfAborted();
      return api.call(method, path, schema, body);
    },
  };
}
