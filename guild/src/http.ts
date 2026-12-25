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
): Promise<z.infer<S>> {
  const res = await fetchFn(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
  const text = await res.text();
  if (!res.ok) throw new ApiError(step, res.status, text.slice(0, 500));
  const parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
  if (!parsed.success) {
    throw new Error(`${step}: unexpected answer: ${parsed.error.message}`);
  }
  return parsed.data;
}
