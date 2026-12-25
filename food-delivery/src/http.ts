import { z } from "zod";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRequest {
  method: Method;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

export class ApiError extends Error {
  constructor(
    readonly step: string,
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${step} refused (${status}): ${detail}`);
  }
}

/** Builds one JSON request; pure, so a test can check the URL, headers and body. */
export function buildRequest(
  method: Method,
  url: string,
  token: string,
  body?: unknown,
): ApiRequest {
  return {
    method,
    url,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

/** Sends it and parses the answer with `schema` (only the fields the seed uses). */
export async function send<S extends z.ZodType>(
  step: string,
  req: ApiRequest,
  schema: S,
  fetchFn: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<z.infer<S>> {
  let res: Response;
  let text: string;
  for (let attempt = 1; ; attempt++) {
    res = await fetchFn(req.url, { method: req.method, headers: req.headers, body: req.body });
    text = await res.text();
    // The gateway rate-limits a service per environment and says when to retry; a seed bursts past it.
    const wait = /retry after (\d+)s/.exec(text)?.[1];
    if (res.status !== 429 || wait === undefined || attempt >= 4) break;
    await sleep((Number(wait) + 1) * 1000);
  }
  if (!res.ok) throw new ApiError(step, res.status, text.slice(0, 500));
  const parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
  if (!parsed.success) {
    throw new Error(`${step}: unexpected answer: ${parsed.error.message}`);
  }
  return parsed.data;
}

/** True when a service is down behind the gateway: 503 E_SERVICE_UNAVAILABLE, or Dispatch relaying a Geo outage as 502 E_UPSTREAM. */
export function isServiceDown(e: unknown): e is ApiError {
  return (
    e instanceof ApiError &&
    ((e.status === 503 && e.detail.includes("E_SERVICE_UNAVAILABLE")) ||
      (e.status === 502 && e.detail.includes("E_UPSTREAM")))
  );
}
