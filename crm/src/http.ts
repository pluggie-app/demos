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

const rpcSchema = z.object({
  result: z
    .object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    })
    .optional(),
  error: z.object({ message: z.string() }).optional(),
});

/** One MCP `tools/call` as a request (stateless JSON-RPC; the environment token is the bearer). */
export function buildToolCall(
  baseUrl: string,
  token: string,
  tool: string,
  args: unknown,
): ApiRequest {
  return {
    method: "POST",
    url: `${baseUrl}/api/mcp`,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
  };
}

/** Runs a tool call and parses the JSON text the tool answers with; a tool error throws with its text. */
export async function callTool<S extends z.ZodType>(
  step: string,
  req: ApiRequest,
  schema: S,
  fetchFn: typeof fetch = fetch,
): Promise<z.infer<S>> {
  const reply = await send(step, req, rpcSchema, fetchFn);
  if (reply.error) throw new ApiError(step, 200, reply.error.message);
  const text = reply.result?.content.find((c) => c.type === "text")?.text ?? "";
  if (reply.result?.isError) throw new ApiError(step, 200, text.slice(0, 500));
  const parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
  if (!parsed.success) throw new Error(`${step}: unexpected answer: ${parsed.error.message}`);
  return parsed.data;
}
