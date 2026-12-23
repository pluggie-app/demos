import { z } from "zod";

/** How the app reaches Pluggie: content tools over MCP, every other service over the gateway. */
export interface Gateway {
  mcp<S extends z.ZodType>(
    tool: string,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.infer<S>>;
  svc<S extends z.ZodType>(
    service: string,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    schema: S,
  ): Promise<z.infer<S>>;
}

export class PluggieError extends Error {
  constructor(
    readonly step: string,
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(`${step} refused (${status} ${code}): ${detail}`);
  }
}

export interface GatewayConfig {
  baseUrl: string;
  /** An environment token with the `mcp` scope. Stays server-side. */
  token: string;
  fetch?: typeof fetch;
}

const McpAnswer = z.object({
  result: z.object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ text: z.string() })).min(1),
  }),
});

const ErrorBody = z.object({ error: z.string(), code: z.string().optional() });

export function createGateway(cfg: GatewayConfig): Gateway {
  const send = cfg.fetch ?? fetch;
  const base = cfg.baseUrl.replace(/\/+$/, "");
  const headers = { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" };

  return {
    async mcp(tool, args, schema) {
      const res = await send(`${base}/api/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: args },
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new PluggieError(tool, res.status, "E_HTTP", text.slice(0, 300));
      const answer = McpAnswer.parse(JSON.parse(text));
      const body = answer.result.content[0]?.text ?? "";
      if (answer.result.isError) {
        const m = /^Error \[(E_[A-Z_]+)\]: ([\s\S]*)$/.exec(body);
        throw new PluggieError(tool, 422, m?.[1] ?? "E_TOOL", (m?.[2] ?? body).slice(0, 300));
      }
      return schema.parse(JSON.parse(body));
    },
    async svc(service, method, path, body, schema) {
      const res = await send(`${base}/api/v1/_svc/${service}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) {
        const err = ErrorBody.safeParse(safeJson(text));
        throw new PluggieError(
          `${service} ${method} ${path}`,
          res.status,
          err.success ? (err.data.code ?? "E_HTTP") : "E_HTTP",
          err.success ? err.data.error : text.slice(0, 300),
        );
      }
      return schema.parse(text === "" ? null : JSON.parse(text));
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
