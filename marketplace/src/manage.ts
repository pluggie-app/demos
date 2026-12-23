import { z } from "zod";
import type { Config } from "./env.ts";

export class ApiError extends Error {
  constructor(
    readonly step: string,
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${step} refused (${status}): ${detail}`);
  }
}

/** The management API of one environment, called with the personal token. */
export function createManage(cfg: Config, fetchFn: typeof fetch = fetch) {
  const base = `${cfg.baseUrl}/api/manage/v1/apps/${cfg.appId}/environments/${cfg.environment}`;
  async function send<S extends z.ZodType>(
    step: string,
    method: string,
    path: string,
    body: unknown,
    schema: S,
  ): Promise<z.infer<S>> {
    const res = await fetchFn(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(step, res.status, text.slice(0, 500));
    const parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
    if (!parsed.success) throw new Error(`${step}: unexpected answer: ${parsed.error.message}`);
    return parsed.data;
  }

  const planSchema = z.object({
    hash: z.string(),
    identical: z.boolean(),
    requiresConfirmation: z.boolean(),
    blocked: z.unknown(),
    changes: z.array(z.unknown()),
  });
  const applySchema = z.object({
    hash: z.string(),
    applied: z.array(z.unknown()),
    skipped: z.array(z.unknown()).optional(),
    failed: z.object({ code: z.string(), message: z.string() }).optional(),
  });
  const tokenSchema = z.object({ token: z.string(), info: z.object({ id: z.string() }) });

  return {
    featureOn: (feature: string) =>
      send(`features.on ${feature}`, "PUT", `/features/${feature}`, {}, z.unknown()),
    plan: (yaml: string) => send("config.plan", "POST", "/config/plan", { yaml }, planSchema),
    async apply(yaml: string, planHash: string) {
      const out = await send(
        "config.apply",
        "POST",
        "/config/apply",
        { yaml, planHash },
        applySchema,
      );
      if (out.failed)
        throw new Error(`config.apply failed: ${out.failed.code}: ${out.failed.message}`);
      return out;
    },
    mintToken: (label: string) =>
      send("tokens.mint", "POST", "/tokens", { label, scope: "mcp" }, tokenSchema),
    revokeToken: (id: string) =>
      send("tokens.revoke", "DELETE", `/tokens/${id}`, undefined, z.unknown()),
  };
}

export type Manage = ReturnType<typeof createManage>;
