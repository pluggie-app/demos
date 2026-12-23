import { z } from "zod";
import { AdminOps } from "./admin.js";
import { handleTurn } from "./agent.js";
import type { Backend } from "./backend.js";
import { Gateway, GatewayError, type FetchFn } from "./gateway.js";
import { PluggieBackend } from "./pluggie.js";
import { adminPage, chatPage } from "./ui.js";

export const agentEnvSchema = z.object({
  PLUGGIE_API_URL: z.url(),
  /** An environment token (scope mcp). Server-side only. */
  PLUGGIE_TOKEN: z.string().min(1),
  /** Gates /admin and /api/admin. */
  ADMIN_KEY: z.string().min(12),
});
export type AgentEnv = z.infer<typeof agentEnvSchema>;

const startSchema = z.object({ email: z.email() });
const messageSchema = z.object({ text: z.string().trim().min(1).max(2000) });
const replySchema = z.object({
  agent: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(2000),
});
const articleSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(200_000),
  category: z.enum(["orders", "shipping", "returns", "account", "billing"]),
  filename: z.string().trim().max(200).default(""),
});

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const html = (body: string): Response =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });

export const slugify = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

function sameKey(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface AppDeps {
  backend: Backend;
  admin: AdminOps;
  adminKey: string;
  now?: () => Date;
}

export function depsFromEnv(rawEnv: Record<string, unknown>, fetchFn?: FetchFn): AppDeps {
  const parsed = agentEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`the agent is not configured:\n${lines.join("\n")}`);
  }
  const env = parsed.data;
  const gw = new Gateway(env.PLUGGIE_API_URL.replace(/\/+$/, ""), env.PLUGGIE_TOKEN, fetchFn);
  const backend = new PluggieBackend(gw);
  return { backend, admin: new AdminOps(gw, backend), adminKey: env.ADMIN_KEY };
}

async function body<S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new HttpError(400, "the body must be JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new HttpError(
      422,
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  return parsed.data;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function route(request: Request, deps: AppDeps): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const { method } = request;
  const now = deps.now?.() ?? new Date();

  if (method === "GET" && parts.length === 0) return html(chatPage());
  if (method === "GET" && parts[0] === "admin" && parts.length === 1) return html(adminPage());
  if (method === "GET" && parts[0] === "healthz") return json({ ok: true });

  // The nightly job calls this; rebuilding an index from the stored articles is idempotent, so it needs no secret.
  if (method === "POST" && parts[0] === "hooks" && parts[1] === "reindex")
    return json(await deps.admin.reindex());

  if (parts[0] === "api" && parts[1] === "conversations") {
    if (method === "POST" && parts.length === 2) {
      const { email } = await body(request, startSchema);
      const c = await deps.backend.createConversation(email);
      return json({ id: c.id, status: c.status }, 201);
    }
    const id = parts[2];
    if (id && parts[3] === "messages") {
      const conversation = await deps.backend.getConversation(id);
      if (!conversation) throw new HttpError(404, "conversation not found");
      if (method === "GET")
        return json({ status: conversation.status, messages: await deps.backend.listMessages(id) });
      if (method === "POST") {
        const { text } = await body(request, messageSchema);
        const reply = await handleTurn(deps.backend, conversation, text, now);
        return json({ reply: reply.message, tool: reply.tool, sources: reply.sources });
      }
    }
  }

  if (parts[0] === "api" && parts[1] === "admin") {
    const key = request.headers.get("x-admin-key") ?? "";
    if (!sameKey(key, deps.adminKey)) throw new HttpError(401, "missing or wrong admin key");
    if (method === "GET" && parts[2] === "stats") return json(await deps.admin.stats());
    if (method === "GET" && parts[2] === "conversations" && parts.length === 3)
      return json({ items: await deps.admin.conversations() });
    if (method === "GET" && parts[2] === "conversations" && parts[4] === "messages")
      return json({ messages: await deps.backend.listMessages(parts[3] ?? "") });
    if (method === "POST" && parts[2] === "conversations" && parts[4] === "reply") {
      const { agent, text } = await body(request, replySchema);
      await deps.admin.agentReply(parts[3] ?? "", agent, text);
      return json({ ok: true });
    }
    if (method === "GET" && parts[2] === "tickets")
      return json({ items: await deps.admin.tickets() });
    if (method === "GET" && parts[2] === "inbox") return json(await deps.admin.inbox());
    if (method === "POST" && parts[2] === "kb") {
      const a = await body(request, articleSchema);
      const saved = await deps.admin.addArticle({
        slug: slugify(a.title),
        title: a.title,
        body: a.body,
        category: a.category,
        source_file: a.filename,
      });
      return json(saved, 201);
    }
    if (method === "POST" && parts[2] === "reindex") return json(await deps.admin.reindex());
  }
  throw new HttpError(404, "no such route");
}

/** The agent as one fetch handler: Workers, Node, Bun and Deno all run it unchanged. */
export async function handle(request: Request, deps: AppDeps): Promise<Response> {
  try {
    return await route(request, deps);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    if (err instanceof GatewayError)
      return json({ error: `Pluggie refused ${err.step}`, status: err.status }, 502);
    throw err;
  }
}
