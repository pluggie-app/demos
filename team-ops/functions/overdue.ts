import { Gateway, errorResponse, isOverdue, json, notify, today } from "./_lib.ts";

/** Tells each assignee once per day about a task past its due date. */
export async function runOverdue(
  gw: Gateway,
  day: string,
): Promise<{ day: string; alerted: string[] }> {
  const tasks = await gw.list("tasks");
  const alerted: string[] = [];
  for (const t of tasks) {
    const task = {
      id: t.id,
      title: String(t.title ?? ""),
      state: String(t.state ?? "todo"),
      due_date: typeof t.due_date === "string" ? t.due_date : null,
      assignee: typeof t.assignee === "string" ? t.assignee : null,
    };
    if (!isOverdue(task, day) || !task.assignee) continue;
    if (typeof t.overdue_notified_on === "string" && t.overdue_notified_on.slice(0, 10) === day)
      continue;
    await notify(
      gw,
      "task-overdue",
      task.assignee,
      { title: task.title, due: task.due_date?.slice(0, 10) ?? "" },
      `overdue:${t.id}:${day}`,
    );
    await gw.update("tasks", t.id, { overdue_notified_on: day });
    alerted.push(t.id);
  }
  return { day, alerted };
}

export default {
  async fetch(): Promise<Response> {
    try {
      return json(200, await runOverdue(Gateway.fromDeno(), today()));
    } catch (err) {
      return errorResponse(err);
    }
  },
};
