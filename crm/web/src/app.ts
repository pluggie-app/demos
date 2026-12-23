import { z } from "zod";
import { crm, STAGES, type Crm } from "./crm";
import { PAGE } from "./page";
import { assertCan, ForbiddenError, type Action } from "./permissions";
import {
  configFromEnv,
  createInbox,
  createPluggie,
  PluggieConfigError,
  PluggieError,
  unwrap,
} from "./pluggie";
import { COOKIE, cookieOf, issue, verify, type Member } from "./session";
import { CaptchaError, verifyTurnstile } from "./turnstile";

export interface AppOptions {
  /** How the app reaches Pluggie; the Worker entry passes a cached fetch. */
  fetch?: (request: Request) => Promise<Response>;
}

const RESOURCE = "sales-call";
const LEAD_FORM = "contact-sales";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const body = {
  session: z.object({ email: z.email() }),
  deal: z.object({
    title: z.string().min(1),
    value: z.number().min(0),
    contactId: z.string().optional(),
    companyId: z.string().optional(),
  }),
  stage: z.object({ stage: z.enum(STAGES) }),
  contact: z.object({
    name: z.string().min(1),
    email: z.email(),
    phone: z.string().optional(),
    companyId: z.string().optional(),
  }),
  company: z.object({ name: z.string().min(1), domain: z.string().optional() }),
  note: z.object({
    kind: z.enum(["note", "call", "email", "meeting"]).default("note"),
    text: z.string().min(1),
  }),
  followup: z.object({
    title: z.string().min(1),
    dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    owner: z.email().optional(),
  }),
  attach: z.object({
    filename: z.string().min(1),
    contentType: z.string().min(1),
    dataBase64: z.string().min(1),
  }),
  role: z.object({ role: z.string() }),
  lead: z.object({ answers: z.record(z.string(), z.unknown()), captchaToken: z.string().min(1) }),
  book: z.object({
    name: z.string().min(1),
    email: z.email(),
    start: z.string(),
    end: z.string(),
    captchaToken: z.string().min(1),
  }),
};

function secret(env: Record<string, unknown>, name: string): string {
  const v = env[name];
  if (typeof v !== "string" || v === "") throw new PluggieConfigError(`${name} is not set`);
  return v;
}

const dayRange = (date: string): { from: string; to: string } => ({
  from: `${date}T00:00:00Z`,
  to: `${date}T23:59:59Z`,
});

async function route(
  request: Request,
  env: Record<string, unknown>,
  options: AppOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const method = request.method;
  const doFetch = options.fetch ?? ((r: Request) => fetch(r));
  const config = configFromEnv(env);
  const cfg = { baseUrl: config.baseUrl, token: config.token, fetch: doFetch };
  const data: Crm = crm(cfg);
  const readBody = async <S extends z.ZodType>(schema: S): Promise<z.infer<S>> =>
    schema.parse(await request.json());

  if (method === "GET" && (parts.length === 0 || parts[0] === "lead" || parts[0] === "book")) {
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

  if (method === "POST" && parts[0] === "hooks" && parts[1] === "followups") {
    if (request.headers.get("x-cron-secret") !== secret(env, "CRON_SECRET")) {
      return json({ error: "bad cron secret", code: "E_AUTH" }, 401);
    }
    return json(await followupDigest(data, new Date()));
  }

  if (parts[0] !== "api")
    return json({ error: `no route for ${method} ${url.pathname}`, code: "E_NOT_FOUND" }, 404);
  const api = parts.slice(1);
  const route = `${method} /${api.join("/")}`;

  // Public: the lead form, the booking page, and sign-in.
  if (route === "GET /config")
    return json({ turnstileSiteKey: String(env.TURNSTILE_SITE_KEY ?? "") });

  if (route === "POST /leads") {
    const input = await readBody(body.lead);
    const target = `${config.baseUrl}/api/v1/_project/${secret(env, "PLUGGIE_ENVIRONMENT_ID")}/_forms/${LEAD_FORM}`;
    const res = await doFetch(
      new Request(target, {
        method: "POST",
        headers: { "content-type": "application/json", origin: url.origin },
        body: JSON.stringify(input),
      }),
    );
    return new Response(await res.text(), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  }

  if (route === "GET /slots") {
    const date = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .parse(url.searchParams.get("date"));
    const { from, to } = dayRange(date);
    return json({ slots: await data.slots(RESOURCE, from, to) });
  }

  if (route === "POST /book") {
    const input = await readBody(body.book);
    await verifyTurnstile(
      fetch,
      secret(env, "TURNSTILE_SECRET"),
      input.captchaToken,
      request.headers.get("cf-connecting-ip"),
    );
    const { from, to } = dayRange(input.start.slice(0, 10));
    const open = await data.slots(RESOURCE, from, to);
    if (
      !open.some(
        (s) =>
          Date.parse(s.start) === Date.parse(input.start) &&
          Date.parse(s.end) === Date.parse(input.end),
      )
    ) {
      return json({ error: "that time is no longer free", code: "E_CONFLICT" }, 409);
    }
    const pluggie = createPluggie({ ...config, fetch: doFetch });
    const booking = await unwrap(
      pluggie.scheduling.POST("/bookings", {
        body: {
          resource: RESOURCE,
          start: input.start,
          end: input.end,
          subject: input.email,
          contact: { email: input.email },
          idempotencyKey: `book:${input.email}:${input.start}`,
          metadata: { name: input.name },
        },
      }),
    );
    const existing = (await data.contacts(input.email)).find((c) => c.email === input.email);
    const contactId =
      existing?.id ??
      (await data.saveContact({ name: input.name, email: input.email, lifecycle: "lead" })).id;
    // The note goes on the contact's open deal so the pipeline view shows the meeting.
    const deal = (await data.deals()).find(
      (d) => d.contactId === contactId && d.stage !== "won" && d.stage !== "lost",
    );
    await data.note(
      deal ? { dealId: deal.id } : { contactId },
      "meeting",
      `Booked a sales call for ${input.start}.`,
    );
    return json({ booking }, 201);
  }

  if (route === "POST /session") {
    const { email } = await readBody(body.session);
    const member = await data.member(email);
    if (!member) return json({ error: "no such team member", code: "E_NOT_FOUND" }, 404);
    const value = await issue(secret(env, "SESSION_SECRET"), member.email);
    return json({ member }, 200, {
      "set-cookie": `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800`,
    });
  }
  if (route === "DELETE /session") {
    return json({ ok: true }, 200, {
      "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    });
  }
  if (route === "GET /team/login")
    return json({ members: (await data.team()).map((t) => t.member) });

  // Everything below needs a signed-in team member.
  const email = await verify(secret(env, "SESSION_SECRET"), cookieOf(request, COOKIE));
  const me: Member | null = email ? await data.member(email) : null;
  if (!me) return json({ error: "sign in first", code: "E_AUTH" }, 401);
  const need = (action: Action): void => assertCan(me.role, action);
  const id = api[1] ?? "";

  if (route === "GET /me") return json({ member: me });
  need("read");

  if (route === "GET /pipeline") return json({ stages: STAGES, deals: await data.deals() });
  if (route === "GET /contacts")
    return json({ contacts: await data.contacts(url.searchParams.get("q") ?? undefined) });
  if (route === "GET /companies") return json({ companies: await data.companies() });
  if (route === "GET /reports") {
    const [pipeline, followups] = await Promise.all([
      data.pipelineReport(),
      data.openFollowupsByOwner(),
    ]);
    return json({ pipeline, followups });
  }
  if (route === "GET /team") return json({ team: await data.team() });
  if (route === "GET /inbox") {
    const pluggie = createPluggie({ ...config, fetch: doFetch });
    return json(await createInbox(pluggie.notify, me.email).list({ limit: 20 }));
  }
  if (method === "GET" && api[0] === "deals" && api.length === 2) {
    const [activity, followups, attachments] = await Promise.all([
      data.activity(id),
      data.followups({ dealId: id }),
      data.attachments(id),
    ]);
    return json({ activity, followups, attachments });
  }
  if (method === "GET" && api[0] === "files" && api.length === 2)
    return json({ url: await data.fileLink(id) });

  if (route === "POST /deals") {
    need("write");
    return json(await data.saveDeal(await readBody(body.deal)), 201);
  }
  if (route === "POST /contacts") {
    need("write");
    return json(await data.saveContact(await readBody(body.contact)), 201);
  }
  if (route === "POST /companies") {
    need("write");
    return json(await data.saveCompany(await readBody(body.company)), 201);
  }
  if (method === "POST" && api[0] === "deals" && api[2] === "stage") {
    need("move_deal");
    await data.saveDeal({ id, stage: (await readBody(body.stage)).stage });
    return json({ ok: true });
  }
  if (method === "POST" && api[0] === "deals" && api[2] === "notes") {
    need("write");
    const n = await readBody(body.note);
    await data.note({ dealId: id }, n.kind, n.text);
    return json({ ok: true }, 201);
  }
  if (method === "POST" && api[0] === "deals" && api[2] === "followups") {
    need("write");
    const f = await readBody(body.followup);
    await data.addFollowup({
      dealId: id,
      title: f.title,
      dueAt: f.dueAt,
      owner: f.owner ?? me.email,
    });
    return json({ ok: true }, 201);
  }
  if (method === "POST" && api[0] === "deals" && api[2] === "attachments") {
    need("write");
    await data.attach({ dealId: id, ...(await readBody(body.attach)), by: me.email });
    return json({ ok: true }, 201);
  }
  if (method === "POST" && api[0] === "followups" && api[2] === "done") {
    need("write");
    await data.completeFollowup(id);
    return json({ ok: true });
  }
  if (method === "DELETE" && api[0] === "deals" && api.length === 2) {
    need("delete");
    await data.deleteDeal(id);
    return json({ ok: true });
  }
  if (method === "PUT" && api[0] === "team" && api.length === 2) {
    need("manage_team");
    await data.setRole(id, (await readBody(body.role)).role);
    return json({ ok: true });
  }

  return json({ error: `no route for ${method} ${url.pathname}`, code: "E_NOT_FOUND" }, 404);
}

/** Sends one in-app reminder per open follow-up that is due; idempotent per day, so reruns are safe. */
export async function followupDigest(data: Crm, now: Date): Promise<{ due: number }> {
  const today = now.toISOString().slice(0, 10);
  const [open, deals] = await Promise.all([data.followups({ openOnly: true }), data.deals()]);
  const due = open.filter((f) => f.dueAt <= today);
  for (const f of due) {
    const deal = deals.find((d) => d.id === f.dealId)?.title ?? "a deal";
    await data.notifyFollowup(f.owner, deal, f.title, `followup:${f.id}:${today}`);
  }
  return { due: due.length };
}

/** The app. Errors become `{ error, code }` answers, the same shape Pluggie uses. */
export function createApp(options: AppOptions = {}) {
  return {
    async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
      try {
        return await route(request, env, options);
      } catch (e) {
        if (e instanceof PluggieError)
          return json({ error: e.message, code: e.code, requestId: e.requestId }, e.status);
        if (e instanceof ForbiddenError)
          return json({ error: e.message, code: "E_FORBIDDEN" }, 403);
        if (e instanceof CaptchaError) return json({ error: e.message, code: "E_CAPTCHA" }, 400);
        if (e instanceof z.ZodError)
          return json(
            {
              error: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
              code: "E_VALIDATION",
            },
            400,
          );
        if (e instanceof PluggieConfigError)
          return json({ error: e.message, code: "E_UNCONFIGURED" }, 503);
        throw e;
      }
    },
  };
}

export default createApp();
