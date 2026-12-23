import {
  Gateway,
  audit,
  errorResponse,
  isRecord,
  json,
  meter,
  notify,
  optStr,
  str,
} from "./_lib.ts";

export interface EntryEvent {
  event: string;
  collection: string;
  entry: { id: string; data: Record<string, unknown> };
}

export function parseEvent(v: unknown): EntryEvent {
  if (!isRecord(v) || !isRecord(v.entry) || !isRecord(v.entry.data))
    throw new Error("not an entry event");
  return {
    event: str(v.event, "event"),
    collection: str(v.collection, "collection"),
    entry: { id: str(v.entry.id, "entry.id"), data: v.entry.data },
  };
}

async function onTask(gw: Gateway, evt: EntryEvent): Promise<void> {
  const task = evt.entry.data;
  const assignee = optStr(task.assignee);
  const title = optStr(task.title) ?? "Untitled";
  if (evt.event === "entry.created" && assignee) {
    await notify(
      gw,
      "task-assigned",
      assignee,
      {
        title,
        due: optStr(task.due_date)?.slice(0, 10) ?? "no date",
        project: "your project",
      },
      `assigned:${evt.entry.id}`,
    );
  }
  if (task.state === "review" && task.needs_approval === true) {
    const subject_ref = `tasks:${evt.entry.id}`;
    const existing = (await gw.list("approvals")).find(
      (a) => a.subject_ref === subject_ref && (a.state ?? "pending") === "pending",
    );
    if (!existing) {
      await gw.create("approvals", {
        kind: "task_signoff",
        subject_ref,
        summary: `Sign off: ${title}`,
        requested_by: assignee ?? "system",
      });
      await audit(gw, "system", "approval.auto_requested", subject_ref, {
        reason: "task moved to review",
      });
    }
  }
}

async function onApproval(gw: Gateway, evt: EntryEvent): Promise<void> {
  const approval = evt.entry.data;
  const summary = optStr(approval.summary) ?? "A request";
  if (evt.event === "entry.created") {
    const staff = await gw.list("staff");
    const requester = staff.find((s) => s.user_id === approval.requested_by);
    for (const s of staff.filter((m) => m.role !== "technician")) {
      await notify(
        gw,
        "approval-requested",
        String(s.user_id),
        {
          summary,
          requester: String(requester?.name ?? approval.requested_by ?? "Someone"),
        },
        `approval-requested:${evt.entry.id}:${String(s.user_id)}`,
      );
    }
    return;
  }
  const decision = approval.state;
  if (decision !== "approved" && decision !== "rejected") return;
  const requested_by = optStr(approval.requested_by);
  if (requested_by) {
    await notify(
      gw,
      "approval-decided",
      requested_by,
      {
        summary,
        decision: String(decision),
        note: optStr(approval.note) ?? "",
      },
      `approval-decided:${evt.entry.id}:${String(decision)}`,
    );
  }
  const ref = optStr(approval.subject_ref);
  if (decision === "approved" && ref?.startsWith("tasks:")) {
    const taskId = ref.slice("tasks:".length);
    const task = (await gw.list("tasks")).find((t) => t.id === taskId);
    if (task && task.state === "review") {
      await gw.update("tasks", taskId, { state: "done" });
      await audit(gw, "system", "task.closed_by_approval", ref, { approval: evt.entry.id });
    }
  }
}

/** Reacts to one entry event: metering, notifications and the approval cascade. */
export async function handleEvent(
  gw: Gateway,
  evt: EntryEvent,
  deliveryId: string,
): Promise<string> {
  if (evt.collection === "tasks") await onTask(gw, evt);
  else if (evt.collection === "approvals") await onApproval(gw, evt);
  else return "ignored";
  await meter(gw, `event:${deliveryId}`);
  return "handled";
}

export default {
  async fetch(req: Request): Promise<Response> {
    try {
      const evt = parseEvent(await req.json());
      const deliveryId =
        req.headers.get("x-pluggie-delivery-id") ??
        `${evt.collection}:${evt.entry.id}:${evt.event}`;
      return json(200, { result: await handleEvent(Gateway.fromDeno(), evt, deliveryId) });
    } catch (err) {
      return errorResponse(err);
    }
  },
};
