import { z } from "zod";

/** A refusal from a Pluggie service's REST door: the HTTP status plus the stable E_* code. */
export class RestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(`${code} (${status}): ${message}`);
  }
}

export interface RestCall {
  method: "GET" | "POST";
  /** After `/api/v1/_svc/<service>`, e.g. `/me/subscriptions`. */
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/** The REST door for calls that need an end user's token, which the MCP door cannot carry. */
export interface Rest {
  call<S extends z.ZodType>(userToken: string, req: RestCall, schema: S): Promise<z.infer<S>>;
}

const refusal = z.object({
  code: z.string().optional(),
  error: z
    .union([z.string(), z.object({ code: z.string().optional(), message: z.string() })])
    .optional(),
});

export function parseRefusal(status: number, text: string): RestError {
  let parsed: z.infer<typeof refusal> = {};
  try {
    const out = refusal.safeParse(JSON.parse(text));
    if (out.success) parsed = out.data;
  } catch {
    // A non-JSON body is reported as it is below.
  }
  const nested = typeof parsed.error === "object" ? parsed.error : undefined;
  const code = parsed.code ?? nested?.code ?? "E_UNKNOWN";
  const message =
    nested?.message ?? (typeof parsed.error === "string" ? parsed.error : text.slice(0, 300));
  return new RestError(status, code, message);
}

export function createRest(
  baseUrl: string,
  token: string,
  service: string,
  fetchFn: typeof fetch = fetch,
): Rest {
  return {
    async call(userToken, req, schema) {
      const qs = req.query ? `?${new URLSearchParams(req.query).toString()}` : "";
      const res = await fetchFn(`${baseUrl}/api/v1/_svc/${service}${req.path}${qs}`, {
        method: req.method,
        headers: {
          authorization: `Bearer ${token}`,
          "x-user-token": userToken,
          ...(req.body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
      });
      const text = await res.text();
      if (!res.ok) throw parseRefusal(res.status, text);
      const parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
      if (!parsed.success)
        throw new Error(`${service}${req.path}: unexpected answer: ${parsed.error.message}`);
      return parsed.data;
    },
  };
}
