import { z } from "zod";
import { PluggieError } from "./pluggie";

export interface McpConfig {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetch: (request: Request) => Promise<Response>;
}

const reply = z.object({
  result: z
    .object({
      content: z.array(z.object({ type: z.string(), text: z.string() })),
      isError: z.boolean().optional(),
    })
    .optional(),
  error: z.object({ message: z.string() }).optional(),
});

/** One Pluggie MCP tool call; the answer is zod-parsed, a refusal throws the platform's PluggieError. */
export async function tool<S extends z.ZodType>(
  cfg: McpConfig,
  name: string,
  args: unknown,
  schema: S,
): Promise<z.infer<S>> {
  const res = await cfg.fetch(
    new Request(`${cfg.baseUrl}/api/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${cfg.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const body = reply.parse(await res.json());
  const text = body.result?.content[0]?.text;
  if (body.error || body.result?.isError || text === undefined) {
    const message = body.error?.message ?? text ?? "empty MCP answer";
    const code = /\[(E_[A-Z_]+)\]/.exec(message)?.[1] ?? "E_MCP";
    throw new PluggieError(
      res.status >= 400 ? res.status : 400,
      code,
      `${name}: ${message}`,
      res.headers.get("x-request-id"),
    );
  }
  return schema.parse(JSON.parse(text));
}
