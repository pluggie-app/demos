import { Gateway, digestCounts, errorResponse, json, notify, today } from "./_lib.ts";
import type { Row } from "./_lib.ts";

function toTask(r: Row) {
  return {
    id: r.id,
    title: String(r.title ?? ""),
    state: String(r.state ?? "todo"),
    due_date: typeof r.due_date === "string" ? r.due_date : null,
  };
}

/** Writes the day's digest and sends it to every manager and admin; safe to run twice. */
export async function runDigest(
  gw: Gateway,
  day: string,
): Promise<{ day: string; recipients: number; counts: ReturnType<typeof digestCounts> }> {
  const [tasks, approvals, inventory, staff] = await Promise.all([
    gw.list("tasks"),
    gw.list("approvals"),
    gw.list("inventory"),
    gw.list("staff"),
  ]);
  const counts = digestCounts(
    tasks.map(toTask),
    approvals.map((a) => ({ state: String(a.state) })),
    inventory.map((i) => ({
      quantity: Number(i.quantity ?? 0),
      reorder_level: Number(i.reorder_level ?? 0),
    })),
    day,
  );
  const already = (await gw.list("digests")).some((d) => String(d.day).slice(0, 10) === day);
  if (!already) await gw.create("digests", { day, summary: counts });
  const recipients = staff.filter((s) => s.role !== "technician");
  for (const s of recipients) {
    await notify(
      gw,
      "daily-digest",
      String(s.user_id),
      {
        open: String(counts.open),
        overdue: String(counts.overdue),
        pending: String(counts.pending),
      },
      `digest:${day}:${String(s.user_id)}`,
    );
  }
  return { day, recipients: recipients.length, counts };
}

export default {
  async fetch(): Promise<Response> {
    try {
      return json(200, await runDigest(Gateway.fromDeno(), today()));
    } catch (err) {
      return errorResponse(err);
    }
  },
};
