import { z } from "zod";
import { createInbox, createPluggie } from "./pluggie/index.ts";
import { page, renderError } from "./view.js";

const env = z.object({ PLUGGIE_API_URL: z.string().url(), PLUGGIE_TOKEN: z.string().min(1) });
export type Env = z.infer<typeof env>;

/** Every action the UI can run: a form field list each, nothing else is ever forwarded. */
const ACTIONS = {
  "tasks.create": ["title", "assignee", "due_date", "priority", "needs_approval"],
  "tasks.move": ["id", "state"],
  "approvals.request": ["kind", "summary", "amount"],
  "approvals.decide": ["id", "decision", "note"],
  "inventory.adjust": ["sku", "delta"],
} as const;
type ActionName = keyof typeof ACTIONS;
const NUMERIC = new Set(["amount", "delta"]);
const BOOLEAN = new Set(["needs_approval"]);

const PERSONA = /^[a-z0-9._-]{1,64}$/;

function isAction(name: string): name is ActionName {
  return Object.hasOwn(ACTIONS, name);
}

export function paramsFor(action: ActionName, form: FormData): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const field of ACTIONS[action]) {
    const raw = form.get(field);
    if (typeof raw !== "string" || raw === "") continue;
    params[field] = NUMERIC.has(field) ? Number(raw) : BOOLEAN.has(field) ? raw === "on" : raw;
  }
  return params;
}

function persona(request: Request): string | null {
  const cookie = /(?:^|; )as=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
  return cookie !== undefined && PERSONA.test(cookie) ? cookie : null;
}

async function call(
  config: Env,
  as: string,
  action: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(`${config.PLUGGIE_API_URL}/api/v1/_fn/team-ops-api`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.PLUGGIE_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ as, action, params }),
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const message = z.object({ error: z.string() }).safeParse(body);
    throw new Error(
      message.success ? message.data.error : `Team Ops API answered ${response.status}`,
    );
  }
  return body;
}

function html(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

function redirect(to: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { location: to, ...headers } });
}

export async function handle(request: Request, rawEnv: Record<string, unknown>): Promise<Response> {
  const parsed = env.safeParse(rawEnv);
  if (!parsed.success)
    return html(
      renderError("The app is not configured: PLUGGIE_API_URL and PLUGGIE_TOKEN are required."),
      503,
    );
  const config = parsed.data;
  const url = new URL(request.url);
  const as = persona(request);

  if (request.method === "POST" && url.pathname === "/as") {
    const chosen = String((await request.formData()).get("as") ?? "");
    if (!PERSONA.test(chosen)) return html(renderError("Pick a person from the list."), 400);
    return redirect("/", {
      "set-cookie": `as=${chosen}; Path=/; Max-Age=2592000; SameSite=Lax; Secure; HttpOnly`,
    });
  }

  if (request.method === "POST" && url.pathname === "/act" && as !== null) {
    const form = await request.formData();
    const action = String(form.get("action") ?? "");
    if (!isAction(action)) return html(renderError(`Unknown action ${action}.`), 400);
    try {
      await call(config, as, action, paramsFor(action, form));
      return redirect(`/?done=${encodeURIComponent(action)}`);
    } catch (e) {
      return redirect(`/?error=${encodeURIComponent(e instanceof Error ? e.message : "failed")}`);
    }
  }

  if (request.method !== "GET" || url.pathname !== "/") return html(renderError("Not found."), 404);
  const flash = { done: url.searchParams.get("done"), error: url.searchParams.get("error") };
  if (as === null) return html(page({ as: null, flash, data: null }));
  try {
    // The inbox comes straight from the Notify service through the starter-kit client.
    const notify = createPluggie({
      baseUrl: config.PLUGGIE_API_URL,
      token: config.PLUGGIE_TOKEN,
    }).notify;
    const [data, inbox] = await Promise.all([
      call(config, as, "overview", {}),
      createInbox(notify, as).list({ limit: 8 }),
    ]);
    const feed =
      data !== null &&
      typeof data === "object" &&
      "me" in data &&
      (data.me as { role?: string }).role !== "technician"
        ? await call(config, as, "audit.list", {})
        : [];
    return html(page({ as, flash, data, inbox, audit: feed }));
  } catch (e) {
    return html(renderError(e instanceof Error ? e.message : "failed"), 502);
  }
}
