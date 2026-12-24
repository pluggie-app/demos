import { createShopperAuth } from "../src/auth.ts";
import { createMcp } from "../src/mcp.ts";
import type { Deps } from "../src/membership.ts";
import { createRest } from "../src/rest.ts";

/** An in-memory Pluggie for the Circle: Auth, the Subscriptions `/me` door, and the MCP tools the demo calls. */

export const BASE = "https://pluggie.test";
export const ISSUER = `${BASE}/api/v1/_svc/auth/id/env1`;
export const TOKEN = "env-token";

interface Sub {
  id: string;
  subject: string;
  plan: string;
  price: string;
  status: "trialing" | "active" | "past_due" | "canceled" | "incomplete";
  trialEnd: string | null;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
}
interface Payment {
  id: string;
  status: string;
  source: { service: string; ref: string };
}

const PLANS = [
  { key: "circle-monthly", trialDays: 14, amount: 800, interval: "month" },
  { key: "circle-yearly", trialDays: 0, amount: 8000, interval: "year" },
  { key: "other-plan", trialDays: 0, amount: 100, interval: "month" },
];
const PERKS = ["free-shipping", "early-access"];
const LIVE = ["trialing", "active", "past_due"];

export function fakeBackend(opts: { portal?: boolean; verification?: boolean } = {}) {
  const users = new Map<string, { id: string; password: string }>();
  const tokens = new Map<string, string>();
  const subs: Sub[] = [];
  const invoices: { id: string; subscriptionId: string; subject: string }[] = [];
  const payments = new Map<string, Payment>();
  const trialed = new Set<string>();
  const hits: { method: string; url: string; userToken: string | null }[] = [];
  let seq = 0;

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const refuse = (status: number, code: string) =>
    json({ error: `${code} happened`, code }, status);

  function auth(path: string, body: { email: string; password: string }): Response {
    const found = users.get(body.email);
    if (path === "/sign-up") {
      if (found) return refuse(409, "E_AUTH_EMAIL_TAKEN");
      if (opts.verification)
        return json({ status: "verification_sent", verificationId: "v", email: body.email });
      users.set(body.email, { id: `user-${++seq}`, password: body.password });
    } else if (found?.password !== body.password) return refuse(401, "E_AUTH_INVALID_CREDENTIALS");
    const user = users.get(body.email);
    const accessToken = `at-${++seq}`;
    tokens.set(accessToken, user?.id ?? "");
    return json({ status: "signed_in", accessToken, expiresIn: 600, user: { id: user?.id } });
  }

  function me(
    method: string,
    path: string,
    subject: string,
    body: Record<string, unknown>,
    q: URLSearchParams,
  ): Response {
    const mine = subs.filter((s) => s.subject === subject);
    const live = mine.filter((s) => LIVE.includes(s.status));
    if (path === "/me/subscriptions")
      return json({ items: mine, nextCursor: null, entitlements: live.length ? PERKS : [] });
    if (path === "/me/invoices")
      return json({
        items: invoices
          .filter(
            (i) =>
              i.subject === subject &&
              (!q.get("subscriptionId") || i.subscriptionId === q.get("subscriptionId")),
          )
          .map((i) => ({ ...i, amountDue: 8000, status: "open" })),
        nextCursor: null,
      });
    if (path === "/me/checkout") {
      const plan = PLANS.find((p) => p.key === body.price);
      if (!plan) return refuse(404, "E_NOT_FOUND");
      if (body.paymentMethod === "fake:decline") return refuse(402, "E_PAYMENT_DECLINED");
      const trial = plan.trialDays > 0 && !trialed.has(`${subject}/${plan.key}`);
      const sub: Sub = {
        id: `sub-${++seq}`,
        subject,
        plan: plan.key,
        price: plan.key,
        status: trial ? "trialing" : body.paymentMethod === "fake:3ds" ? "incomplete" : "active",
        trialEnd: trial ? "2030-01-15T00:00:00.000Z" : null,
        currentPeriodEnd: "2030-02-01T00:00:00.000Z",
        cancelAtPeriodEnd: false,
      };
      if (trial) trialed.add(`${subject}/${plan.key}`);
      subs.push(sub);
      if (sub.status !== "incomplete")
        return json({ status: "complete", subscription: sub, invoice: null });
      const invoice = { id: `inv-${++seq}`, subscriptionId: sub.id, subject };
      const payment = {
        id: `pay-${++seq}`,
        status: "requires_action",
        source: { service: "subscriptions", ref: invoice.id },
      };
      invoices.push(invoice);
      payments.set(payment.id, payment);
      return json({
        status: "requires_action",
        subscription: sub,
        invoice: { ...invoice, amountDue: 8000, status: "open" },
        payment: { id: payment.id, clientSecret: "secret" },
      });
    }
    const one =
      /^\/me\/subscriptions\/([^/]+)\/(complete|preview-change|change|cancel|resume)$/.exec(path);
    const sub = mine.find((s) => s.id === one?.[1]);
    if (!one || !sub || method !== "POST") return refuse(404, "E_NOT_FOUND");
    switch (one[2]) {
      case "complete": {
        const inv = invoices.find((i) => i.subscriptionId === sub.id);
        const waiting = [...payments.values()].find((p) => p.source.ref === inv?.id);
        if (waiting?.status === "requires_action") return refuse(409, "E_CONFLICT");
        sub.status = "active";
        return json({ status: "complete", subscription: sub, invoice: null });
      }
      case "preview-change":
        return json({
          currency: "usd_cents",
          lines: [],
          amountDue: 0,
          credit: sub.status === "active" ? 3500 : 0,
          nextInvoice: { periodStart: sub.currentPeriodEnd, total: 8000, lines: [] },
        });
      case "change":
        sub.price = String(body.price);
        sub.plan = String(body.price);
        return json({
          subscription: sub,
          invoice: null,
          proration: { amountDue: 0, credit: 3500 },
        });
      default:
        sub.cancelAtPeriodEnd = one[2] === "cancel";
        return json({ subscription: sub });
    }
  }

  const tools: Record<string, (a: Record<string, unknown>) => unknown> = {
    subscriptions_plans_public: () => ({
      items: PLANS.map((p) => ({
        key: p.key,
        name: `Plan ${p.key}`,
        entitlements: PERKS,
        trialDays: p.trialDays,
        prices: [{ key: p.key, currency: "usd_cents", amount: p.amount, interval: p.interval }],
      })),
      nextCursor: null,
    }),
    subscriptions_can: (a) => ({
      allowed: subs.some((s) => s.subject === a.subject && LIVE.includes(s.status)),
    }),
    subscriptions_portal_link: (a) => {
      if (!opts.portal) throw new Error("E_UNCONFIGURED: the portal is off");
      return {
        url: `https://portal.test/p/${String(a.subject)}`,
        expiresAt: "2030-01-01T00:15:00.000Z",
      };
    },
    payments_payments_get: (a) => ({ payment: payments.get(String(a.id)) }),
    payments_payments_confirm: (a) => {
      const p = payments.get(String(a.id));
      if (p) p.status = "succeeded";
      return { payment: p };
    },
  };

  const fetchFn = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const method = init.method ?? "GET";
    hits.push({ method, url: input, userToken: headers.get("x-user-token") });
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname === "/api/mcp") {
      const { name, arguments: args } = body.params;
      try {
        const out = tools[name]?.(args);
        if (out === undefined) throw new Error(`unknown tool ${name}`);
        return json({ result: { content: [{ type: "text", text: JSON.stringify(out) }] } });
      } catch (err) {
        return json({ result: { isError: true, content: [{ type: "text", text: String(err) }] } });
      }
    }
    if (url.pathname.startsWith("/api/v1/_svc/auth/id/env1/"))
      return auth(url.pathname.slice("/api/v1/_svc/auth/id/env1".length), body);
    const sub = "/api/v1/_svc/subscriptions";
    if (url.pathname.startsWith(sub)) {
      const subject = tokens.get(headers.get("x-user-token") ?? "");
      if (!subject) return refuse(403, "E_FORBIDDEN");
      return me(method, url.pathname.slice(sub.length), subject, body, url.searchParams);
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;

  const deps = (): Deps => ({
    mcp: createMcp(BASE, TOKEN, fetchFn),
    rest: createRest(BASE, TOKEN, "subscriptions", fetchFn),
    auth: createShopperAuth(ISSUER, "secret", fetchFn),
  });
  return { fetchFn, deps, subs, users, payments, hits };
}
