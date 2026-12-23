import { z } from "zod";

/** One tool call over Pluggie's MCP endpoint; the shop, the seed and the Worker all go through it. */
export interface Mcp {
  call<S extends z.ZodType>(
    tool: string,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.infer<S>>;
}

export class McpError extends Error {
  constructor(
    readonly tool: string,
    readonly detail: string,
  ) {
    super(`${tool} refused: ${detail}`);
  }
}

const envelope = z.object({
  result: z
    .object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    })
    .optional(),
  error: z.object({ message: z.string() }).optional(),
});

/** The endpoint answers JSON or one server-sent event; both carry the same envelope. */
export function parseEnvelope(body: string): z.infer<typeof envelope> {
  const line = body.startsWith("{")
    ? body
    : (body.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5).trim();
  return envelope.parse(JSON.parse(line));
}

/** Seconds a rate-limited answer asks to wait, or undefined when it is some other refusal. */
export function retryAfter(err: unknown): number | undefined {
  if (!(err instanceof McpError) || !/E_RATE_LIMITED/.test(err.detail)) return undefined;
  return Number(/retry after (\d+)s/.exec(err.detail)?.[1] ?? 5);
}

const MAX_WAITS = 6;

export function createMcp(
  baseUrl: string,
  token: string,
  fetchFn: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Mcp {
  let id = 0;
  const once: Mcp["call"] = async (tool, args, schema) => {
    const res = await fetchFn(`${baseUrl}/api/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++id,
        method: "tools/call",
        params: { name: tool, arguments: args },
      }),
    });
    const body = await res.text();
    if (!res.ok) throw new McpError(tool, `${res.status} ${body.slice(0, 300)}`);
    const env = parseEnvelope(body);
    const text = env.result?.content.find((c) => c.type === "text")?.text ?? "";
    if (env.error) throw new McpError(tool, env.error.message);
    if (env.result?.isError) throw new McpError(tool, text.slice(0, 500));
    const parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
    if (!parsed.success) throw new Error(`${tool}: unexpected answer: ${parsed.error.message}`);
    return parsed.data;
  };
  return {
    async call(tool, args, schema) {
      for (let waited = 0; ; waited++) {
        try {
          return await once(tool, args, schema);
        } catch (err) {
          const wait = retryAfter(err);
          if (wait === undefined || waited >= MAX_WAITS) throw err;
          await sleep((wait + 1) * 1000);
        }
      }
    },
  };
}

/** True when a refusal means "already there", so a rerun of the setup does not fail. */
export function isConflict(err: unknown): boolean {
  return (
    err instanceof McpError && /already|exists|conflict|E_CONFLICT|duplicate/i.test(err.detail)
  );
}
