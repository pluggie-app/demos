import {
  Gateway,
  HttpError,
  audit,
  can,
  canDecide,
  digestCounts,
  errorResponse,
  isRecord,
  json,
  num,
  optStr,
  parseRole,
  str,
  today,
} from "./_lib.ts";
import type { Action, Role, Row } from "./_lib.ts";

export interface Caller {
  user_id: string;
  name: string;
  role: Role;
}

export interface Call {
  as: string;
  action: string;
  params: Record<string, unknown>;
}

export function parseCall(v: unknown): Call {
  if (!isRecord(v)) throw new HttpError(422, "body must be a JSON object");
  const params = v.params === undefined ? {} : v.params;
  if (!isRecord(params)) throw new HttpError(422, "params must be an object");
  return { as: str(v.as, "as"), action: str(v.action, "action"), params };
}

async function resolveCaller(gw: Gateway, user_id: string): Promise<Caller> {
  const staff = (await gw.list("staff")).find((s) => s.user_id === user_id);
  if (!staff) throw new HttpError(401, `no staff member "${user_id}"`);
  return { user_id, name: String(staff.name), role: parseRole(staff.role) };
}

function needs(caller: Caller, action: Action): void {
  if (!can(caller.role, action)) throw new HttpError(403, `a ${caller.role} may not ${action}`);
}

function taskView(t: Row) {
  return {
    id: t.id,
    title: t.title,
    project: t.project ?? null,
    assignee: t.assignee ?? null,
    due_date: typeof t.due_date === "string" ? t.due_date.slice(0, 10) : null,
    priority: t.priority,
    estimate_hours: t.estimate_hours ?? null,
    state: t.state,
    needs_approval: t.needs_approval === true,
    attachments: Array.isArray(t.attachments) ? t.attachments : [],
  };
}

const TASK_FIELDS = [
  "title",
  "project",
  "assignee",
  "due_date",
  "priority",
  "estimate_hours",
  "needs_approval",
] as const;

async function createTask(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  needs(caller, "task.create");
  const data: Record<string, unknown> = { title: str(p.title, "title") };
  for (const f of TASK_FIELDS) if (f !== "title" && p[f] !== undefined) data[f] = p[f];
  const id = await gw.create("tasks", data);
  await audit(gw, caller.user_id, "task.created", `tasks:${id}`, { title: data.title });
  return { id };
}

async function moveTask(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  const id = str(p.id, "id");
  const state = str(p.state, "state");
  const task = (await gw.list("tasks")).find((t) => t.id === id);
  if (!task) throw new HttpError(404, "no such task");
  needs(caller, task.assignee === caller.user_id ? "task.moveOwn" : "task.moveAny");
  await gw.update("tasks", id, { state });
  await audit(gw, caller.user_id, "task.moved", `tasks:${id}`, { from: task.state, to: state });
  return { id, state };
}

async function attachToTask(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  const id = str(p.id, "id");
  const mediaId = str(p.mediaId, "mediaId");
  const task = (await gw.list("tasks")).find((t) => t.id === id);
  if (!task) throw new HttpError(404, "no such task");
  needs(caller, task.assignee === caller.user_id ? "task.moveOwn" : "task.moveAny");
  const attachments = Array.isArray(task.attachments)
    ? [...(task.attachments as unknown[]), mediaId]
    : [mediaId];
  await gw.update("tasks", id, { attachments });
  await audit(gw, caller.user_id, "task.attached", `tasks:${id}`, { mediaId });
  return { id, attachments };
}

async function requestApproval(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  needs(caller, "approval.request");
  const id = await gw.create("approvals", {
    kind: str(p.kind, "kind"),
    summary: str(p.summary, "summary"),
    amount: p.amount === undefined ? 0 : num(p.amount, "amount"),
    subject_ref: optStr(p.subject_ref),
    requested_by: caller.user_id,
  });
  await audit(gw, caller.user_id, "approval.requested", `approvals:${id}`, { summary: p.summary });
  return { id };
}

async function decideApproval(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  const id = str(p.id, "id");
  const decision = str(p.decision, "decision");
  if (decision !== "approved" && decision !== "rejected")
    throw new HttpError(422, "decision must be approved or rejected");
  const approval = (await gw.list("approvals")).find((a) => a.id === id);
  if (!approval) throw new HttpError(404, "no such approval");
  if (approval.state !== "pending") throw new HttpError(409, `already ${String(approval.state)}`);
  if (approval.requested_by === caller.user_id)
    throw new HttpError(403, "you cannot decide your own request");
  if (
    !canDecide(caller.role, { kind: String(approval.kind), amount: Number(approval.amount ?? 0) })
  ) {
    throw new HttpError(403, `a ${caller.role} may not decide this ${String(approval.kind)}`);
  }
  await gw.update("approvals", id, {
    state: decision,
    decided_by: caller.user_id,
    note: optStr(p.note) ?? "",
  });
  await audit(gw, caller.user_id, `approval.${decision}`, `approvals:${id}`, {
    note: optStr(p.note) ?? null,
  });
  return { id, state: decision };
}

async function adjustInventory(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  needs(caller, "inventory.adjust");
  const sku = str(p.sku, "sku");
  const delta = num(p.delta, "delta");
  const item = (await gw.list("inventory")).find((i) => i.sku === sku);
  if (!item) throw new HttpError(404, `no item ${sku}`);
  const quantity = Number(item.quantity ?? 0) + delta;
  if (quantity < 0) throw new HttpError(409, `only ${String(item.quantity)} of ${sku} on hand`);
  await gw.update("inventory", item.id, { quantity });
  await audit(gw, caller.user_id, "inventory.adjusted", `inventory:${item.id}`, {
    sku,
    delta,
    quantity,
  });
  return { sku, quantity, low: quantity <= Number(item.reorder_level ?? 0) };
}

async function bookShift(gw: Gateway, caller: Caller, p: Record<string, unknown>) {
  needs(caller, "shift.book");
  const member = str(p.user_id, "user_id");
  const booking = await gw.service("POST", "scheduling/bookings", {
    resource: str(p.crew, "crew"),
    start: str(p.start, "start"),
    end: str(p.end, "end"),
    subject: `staff-${member}`,
    contact: { userId: member },
    idempotencyKey:
      optStr(p.idempotencyKey) ?? `shift:${String(p.crew)}:${String(p.start)}:${member}`,
  });
  await audit(gw, caller.user_id, "shift.booked", `staff-${member}`, {
    crew: p.crew,
    start: p.start,
  });
  return booking;
}

async function overview(gw: Gateway, caller: Caller) {
  const [tasks, approvals, inventory, assets, projects] = await Promise.all([
    gw.list("tasks"),
    gw.list("approvals"),
    gw.list("inventory"),
    gw.list("equipment"),
    gw.list("projects"),
  ]);
  const counts = digestCounts(
    tasks.map((t) => ({
      id: t.id,
      title: String(t.title),
      state: String(t.state),
      due_date: typeof t.due_date === "string" ? t.due_date : null,
    })),
    approvals.map((a) => ({ state: String(a.state) })),
    inventory.map((i) => ({
      quantity: Number(i.quantity ?? 0),
      reorder_level: Number(i.reorder_level ?? 0),
    })),
    today(),
  );
  const mine =
    caller.role === "technician" ? tasks.filter((t) => t.assignee === caller.user_id) : tasks;
  return {
    me: caller,
    counts,
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      client: p.client ?? null,
      status: p.status,
    })),
    tasks: mine.map(taskView),
    approvals: approvals.map((a) => ({
      id: a.id,
      kind: a.kind,
      summary: a.summary,
      amount: a.amount ?? 0,
      state: a.state,
      requested_by: a.requested_by,
      decided_by: a.decided_by ?? null,
      note: a.note ?? null,
      canDecide:
        a.state === "pending" &&
        a.requested_by !== caller.user_id &&
        canDecide(caller.role, { kind: String(a.kind), amount: Number(a.amount ?? 0) }),
    })),
    inventory: inventory.map((i) => ({
      sku: i.sku,
      name: i.name,
      quantity: i.quantity,
      reorder_level: i.reorder_level,
      location: i.location ?? null,
    })),
    assets: assets.map((a) => ({
      tag: a.tag,
      name: a.name,
      status: a.status,
      holder: a.holder ?? null,
      service_due: typeof a.service_due === "string" ? a.service_due.slice(0, 10) : null,
    })),
  };
}

async function auditFeed(gw: Gateway, caller: Caller) {
  needs(caller, "audit.read");
  const rows = await gw.list("audit_log");
  return rows
    .slice(-50)
    .reverse()
    .map((r) => ({
      id: r.id,
      actor: r.actor,
      action: r.action,
      subject: r.subject,
      detail: r.detail ?? null,
    }));
}

/** One entry point for the UI: it names the caller, and every action checks that caller's role. */
export async function dispatch(gw: Gateway, call: Call): Promise<unknown> {
  const caller = await resolveCaller(gw, call.as);
  switch (call.action) {
    case "me":
      return caller;
    case "overview":
      return overview(gw, caller);
    case "tasks.create":
      return createTask(gw, caller, call.params);
    case "tasks.move":
      return moveTask(gw, caller, call.params);
    case "tasks.attach":
      return attachToTask(gw, caller, call.params);
    case "approvals.request":
      return requestApproval(gw, caller, call.params);
    case "approvals.decide":
      return decideApproval(gw, caller, call.params);
    case "inventory.adjust":
      return adjustInventory(gw, caller, call.params);
    case "shifts.book":
      return bookShift(gw, caller, call.params);
    case "audit.list":
      return auditFeed(gw, caller);
    case "inbox":
      return gw.service("GET", `notify/inbox/${caller.user_id}`);
    case "inbox.read":
      return gw.service("POST", `notify/inbox/${caller.user_id}/read`, call.params);
    default:
      throw new HttpError(404, `unknown action ${call.action}`);
  }
}

export default {
  async fetch(req: Request): Promise<Response> {
    try {
      if (req.method !== "POST") throw new HttpError(405, "POST a {as, action, params} body");
      return json(200, await dispatch(Gateway.fromDeno(), parseCall(await req.json())));
    } catch (err) {
      return errorResponse(err);
    }
  },
};
