// Shared by every Team Ops function. `npm run apply` inlines this file into each one, because a
// deployed function is a single module with no imports.

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Row = { id: string } & Record<string, unknown>;
export type Role = "admin" | "manager" | "technician";
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const METER = "task_events";
export const WORKSPACE_SUBJECT = "workspace-team-ops";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function str(v: unknown, field: string): string {
  if (typeof v !== "string" || v === "")
    throw new HttpError(422, `${field} must be a non-empty string`);
  return v;
}

export function optStr(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

export function num(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new HttpError(422, `${field} must be a number`);
  return v;
}

/** The gateway client: a function token calling its own project over the function network. */
export class Gateway {
  constructor(
    private readonly apiUrl: string,
    private readonly token: string,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  static fromDeno(): Gateway {
    const url = Deno.env.get("PLUGGIE_API_URL");
    const token = Deno.env.get("PLUGGIE_FUNCTION_TOKEN");
    if (!url || !token) throw new Error("PLUGGIE_API_URL and PLUGGIE_FUNCTION_TOKEN must be set");
    return new Gateway(url, token);
  }

  async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await this.fetchFn(this.apiUrl + path, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok)
      throw new HttpError(
        res.status === 404 ? 404 : 502,
        `${method} ${path}: ${res.status} ${text.slice(0, 300)}`,
      );
    return text === "" ? null : (JSON.parse(text) as unknown);
  }

  /** One page of a collection (the demo's data sets are small; callers filter in code). */
  async list(collection: string, limit = 200): Promise<Row[]> {
    const out = await this.call("GET", `/api/v1/${collection}?limit=${limit}`);
    if (!isRecord(out) || !Array.isArray(out.data))
      throw new Error(`list ${collection}: unexpected answer`);
    return out.data.filter((r): r is Row => isRecord(r) && typeof r.id === "string");
  }

  async create(collection: string, data: Record<string, unknown>): Promise<string> {
    const out = await this.call("POST", `/api/v1/${collection}`, data);
    if (!isRecord(out)) throw new Error(`create ${collection}: unexpected answer`);
    return str(out.id, "id");
  }

  async update(collection: string, id: string, data: Record<string, unknown>): Promise<void> {
    await this.call("PATCH", `/api/v1/${collection}/${id}`, data);
  }

  async service(method: string, path: string, body?: unknown): Promise<unknown> {
    return this.call(method, `/api/v1/_svc/${path}`, body);
  }
}

export function today(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export async function audit(
  gw: Gateway,
  actor: string,
  action: string,
  subject: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await gw.create("audit_log", { actor, action, subject, detail });
}

/** Records one metered unit against the workspace subscription; the key makes a retry harmless. */
export async function meter(gw: Gateway, idempotencyKey: string, quantity = 1): Promise<void> {
  await gw.service("POST", "subscriptions/usage", {
    idempotencyKey,
    subject: WORKSPACE_SUBJECT,
    meter: METER,
    quantity,
  });
}

export async function notify(
  gw: Gateway,
  template: string,
  user_id: string,
  variables: Record<string, string>,
  idempotencyKey?: string,
): Promise<void> {
  await gw.service("POST", "notify/send", {
    template,
    to: { userId: user_id },
    variables,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

export type Action =
  | "task.create"
  | "task.moveAny"
  | "task.moveOwn"
  | "approval.request"
  | "approval.decide"
  | "inventory.adjust"
  | "shift.book"
  | "audit.read"
  | "asset.update";

const PERMISSIONS: Record<Role, ReadonlySet<Action>> = {
  admin: new Set<Action>([
    "task.create",
    "task.moveAny",
    "task.moveOwn",
    "approval.request",
    "approval.decide",
    "inventory.adjust",
    "shift.book",
    "audit.read",
    "asset.update",
  ]),
  manager: new Set<Action>([
    "task.create",
    "task.moveAny",
    "task.moveOwn",
    "approval.request",
    "approval.decide",
    "inventory.adjust",
    "shift.book",
    "audit.read",
    "asset.update",
  ]),
  technician: new Set<Action>(["task.moveOwn", "approval.request", "inventory.adjust"]),
};

/** A purchase over this amount needs an admin; a manager may decide the rest. */
export const MANAGER_APPROVAL_LIMIT = 500;

export function can(role: Role, action: Action): boolean {
  return PERMISSIONS[role].has(action);
}

export function parseRole(v: unknown): Role {
  if (v === "admin" || v === "manager" || v === "technician") return v;
  throw new Error(`unknown role ${String(v)}`);
}

export function canDecide(role: Role, approval: { kind: string; amount: number }): boolean {
  if (!can(role, "approval.decide")) return false;
  return !(
    approval.kind === "purchase" &&
    approval.amount > MANAGER_APPROVAL_LIMIT &&
    role !== "admin"
  );
}

export interface TaskLike {
  id: string;
  title: string;
  state: string;
  due_date?: string | null;
  assignee?: string | null;
}

export function isOverdue(task: TaskLike, day: string): boolean {
  return (
    task.state !== "done" && typeof task.due_date === "string" && task.due_date.slice(0, 10) < day
  );
}

export interface DigestCounts {
  open: number;
  overdue: number;
  pending: number;
  low_stock: number;
}

export function digestCounts(
  tasks: readonly TaskLike[],
  approvals: readonly { state: string }[],
  inventory: readonly { quantity: number; reorder_level: number }[],
  day: string,
): DigestCounts {
  return {
    open: tasks.filter((t) => t.state !== "done").length,
    overdue: tasks.filter((t) => isOverdue(t, day)).length,
    pending: approvals.filter((a) => a.state === "pending").length,
    low_stock: inventory.filter((i) => i.quantity <= i.reorder_level).length,
  };
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  return json(500, { error: err instanceof Error ? err.message : "unexpected error" });
}
