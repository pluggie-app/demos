import { z } from "zod";

export class GatewayError extends Error {
  constructor(
    readonly step: string,
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${step} refused (${status}): ${detail}`);
  }
}

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

/** The two doors of one Pluggie environment, both opened by one environment token that never leaves the server. */
export class Gateway {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
  ) {}

  /** A service call: `/api/v1/_svc/<path>`. */
  async svc<S extends z.ZodType>(
    step: string,
    method: string,
    path: string,
    body: unknown,
    schema: S,
  ): Promise<z.infer<S>> {
    const res = await this.fetchFn(`${this.baseUrl}/api/v1/_svc${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return this.parse(step, res, schema);
  }

  /** A content tool: JSON-RPC `tools/call` on the content MCP endpoint. */
  async tool<S extends z.ZodType>(
    step: string,
    name: string,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.infer<S>> {
    const res = await this.fetchFn(`${this.baseUrl}/api/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    const rpc = await this.parse(step, res, rpcSchema);
    const text = rpc.result.content[0]?.text ?? "";
    if (rpc.result.isError) throw new GatewayError(step, 200, text.slice(0, 500));
    return this.validate(step, JSON.parse(text), schema);
  }

  private async parse<S extends z.ZodType>(
    step: string,
    res: Response,
    schema: S,
  ): Promise<z.infer<S>> {
    const text = await res.text();
    if (!res.ok) throw new GatewayError(step, res.status, text.slice(0, 500));
    return this.validate(step, text === "" ? null : JSON.parse(text), schema);
  }

  private validate<S extends z.ZodType>(step: string, value: unknown, schema: S): z.infer<S> {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new Error(`${step}: unexpected answer: ${parsed.error.message}`);
    return parsed.data;
  }
}

const rpcSchema = z.object({
  result: z.object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ text: z.string() })),
  }),
});
