import { z } from "zod";

const esc = (v: unknown): string =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

const task = z.object({
  id: z.string(),
  title: z.string(),
  state: z.string(),
  assignee: z.string().nullish(),
  due_date: z.string().nullish(),
  priority: z.string().nullish(),
  overdue: z.boolean().nullish(),
});
const approval = z.object({
  id: z.string(),
  kind: z.string(),
  summary: z.string(),
  amount: z.number(),
  state: z.string(),
  requested_by: z.string(),
  decided_by: z.string().nullish(),
  canDecide: z.boolean(),
});
const overview = z.object({
  me: z.object({ user_id: z.string(), name: z.string(), role: z.string() }),
  counts: z.object({
    open: z.number(),
    overdue: z.number(),
    pending: z.number(),
    low_stock: z.number(),
  }),
  tasks: z.array(task),
  approvals: z.array(approval),
  inventory: z.array(
    z.object({
      sku: z.string(),
      name: z.string(),
      quantity: z.number(),
      reorder_level: z.number(),
    }),
  ),
  assets: z.array(
    z.object({
      tag: z.string(),
      name: z.string(),
      status: z.string(),
      holder: z.string().nullish(),
      service_due: z.string().nullish(),
    }),
  ),
});
const message = z.object({ title: z.string().nullish(), body: z.string().nullish() });
const inboxList = z
  .union([
    z.object({ items: z.array(message) }),
    z.object({ data: z.array(message) }).transform((v) => ({ items: v.data })),
  ])
  .catch({ items: [] });
const auditList = z
  .array(z.object({ actor: z.string(), action: z.string(), subject: z.string() }))
  .catch([]);

const PEOPLE: [string, string][] = [
  ["amara", "Amara · admin"],
  ["ben", "Ben · manager"],
  ["chloe", "Chloe · technician"],
  ["dev", "Dev · technician"],
  ["elena", "Elena · technician"],
];
const NEXT: Record<string, string[]> = {
  todo: ["in_progress"],
  in_progress: ["blocked", "review"],
  blocked: ["in_progress"],
  review: ["in_progress", "done"],
  done: [],
};

const STYLE = `body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#1b1f24}main{max-width:1000px;margin:0 auto;padding:16px}
header{background:#0f3d3e;color:#fff;padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}header h1{font-size:18px;margin:0;flex:1}
section{background:#fff;border:1px solid #dde1e6;border-radius:8px;padding:12px 16px;margin:12px 0}h2{font-size:15px;margin:0 0 8px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:6px 8px;border-top:1px solid #eceff2;vertical-align:middle}
.stats{display:flex;gap:12px;flex-wrap:wrap}.stat{flex:1;min-width:120px}.stat b{font-size:24px;display:block}
.flash{padding:8px 12px;border-radius:6px;margin:12px 0}.ok{background:#e3f6ea}.bad{background:#fde7e7}
button,select,input{font:inherit;padding:4px 8px;border:1px solid #bcc3cc;border-radius:6px;background:#fff}button{cursor:pointer}
button.primary{background:#0f3d3e;color:#fff;border-color:#0f3d3e}form.inline{display:inline}.late{color:#b42318;font-weight:600}.muted{color:#5b6672}`;

function layout(body: string, who = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Team Ops</title><style>${STYLE}</style></head><body><header><h1>Team Ops</h1>${who}</header><main>${body}</main></body></html>`;
}

export function renderError(message: string): string {
  return layout(
    `<div class="flash bad" role="alert">${esc(message)}</div><p><a href="/">Back</a></p>`,
  );
}

function picker(current: string | null): string {
  const options = PEOPLE.map(
    ([id, label]) =>
      `<option value="${id}"${id === current ? " selected" : ""}>${esc(label)}</option>`,
  ).join("");
  return `<form method="post" action="/as" class="inline"><label>Signed in as <select name="as" onchange="this.form.submit()">${current === null ? "<option value=''>Choose…</option>" : ""}${options}</select></label><noscript><button>Go</button></noscript></form>`;
}

function moveForms(t: z.infer<typeof task>): string {
  return (NEXT[t.state] ?? [])
    .map(
      (s) =>
        `<form method="post" action="/act" class="inline"><input type="hidden" name="action" value="tasks.move"><input type="hidden" name="id" value="${esc(t.id)}"><button name="state" value="${s}">${esc(s.replace("_", " "))}</button></form>`,
    )
    .join(" ");
}

export interface PageInput {
  as: string | null;
  flash: { done: string | null; error: string | null };
  data: unknown;
  inbox?: unknown;
  audit?: unknown;
}

export function page(input: PageInput): string {
  const flash =
    input.flash.error !== null
      ? `<div class="flash bad" role="alert">${esc(input.flash.error)}</div>`
      : input.flash.done !== null
        ? `<div class="flash ok" role="status">Done: ${esc(input.flash.done)}</div>`
        : "";
  if (input.as === null || input.data === null) {
    return layout(
      `${flash}<section><h2>Welcome</h2><p>A demo field-service workspace on Pluggie. Pick a person: there are no passwords, roles are enforced by the backend.</p></section>`,
      picker(null),
    );
  }
  const d = overview.parse(input.data);
  const inbox = inboxList.parse(input.inbox).items;
  const audit = auditList.parse(input.audit);
  const manager = d.me.role !== "technician";

  const stats = `<section><div class="stats"><div class="stat"><b>${d.counts.open}</b>open tasks</div><div class="stat"><b class="${d.counts.overdue > 0 ? "late" : ""}">${d.counts.overdue}</b>overdue</div><div class="stat"><b>${d.counts.pending}</b>awaiting approval</div><div class="stat"><b>${d.counts.low_stock}</b>low stock</div></div></section>`;

  const tasks = `<section><h2>Tasks</h2><table><tr><th>Task</th><th>Who</th><th>Due</th><th>State</th><th></th></tr>${d.tasks.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.assignee)}</td><td class="${t.overdue === true ? "late" : ""}">${esc(t.due_date)}</td><td>${esc(t.state)}</td><td>${moveForms(t)}</td></tr>`).join("")}</table>${manager ? `<form method="post" action="/act"><input type="hidden" name="action" value="tasks.create"><p><input name="title" placeholder="New task" required> <select name="assignee">${PEOPLE.map(([id]) => `<option>${id}</option>`).join("")}</select> <input type="date" name="due_date"> <label><input type="checkbox" name="needs_approval"> needs sign-off</label> <button class="primary">Add</button></p></form>` : ""}</section>`;

  const approvals = `<section><h2>Approvals</h2><table><tr><th>Request</th><th>By</th><th>Amount</th><th>State</th><th></th></tr>${d.approvals.map((a) => `<tr><td>${esc(a.summary)} <span class="muted">${esc(a.kind)}</span></td><td>${esc(a.requested_by)}</td><td>£${esc(a.amount)}</td><td>${esc(a.state)}${a.decided_by != null ? ` by ${esc(a.decided_by)}` : ""}</td><td>${a.canDecide ? ["approved", "rejected"].map((x) => `<form method="post" action="/act" class="inline"><input type="hidden" name="action" value="approvals.decide"><input type="hidden" name="id" value="${esc(a.id)}"><button name="decision" value="${x}">${x === "approved" ? "Approve" : "Reject"}</button></form>`).join(" ") : ""}</td></tr>`).join("")}</table></section>`;

  const inventory = `<section><h2>Inventory</h2><table><tr><th>Item</th><th>On hand</th><th></th></tr>${d.inventory.map((i) => `<tr><td>${esc(i.name)} <span class="muted">${esc(i.sku)}</span></td><td class="${i.quantity <= i.reorder_level ? "late" : ""}">${i.quantity}${i.quantity <= i.reorder_level ? " (low)" : ""}</td><td>${[-1, 1].map((n) => `<form method="post" action="/act" class="inline"><input type="hidden" name="action" value="inventory.adjust"><input type="hidden" name="sku" value="${esc(i.sku)}"><button name="delta" value="${n}">${n > 0 ? "+1" : "−1"}</button></form>`).join(" ")}</td></tr>`).join("")}</table></section>`;

  const equipment = `<section><h2>Equipment</h2><table>${d.assets.map((a) => `<tr><td>${esc(a.name)} <span class="muted">${esc(a.tag)}</span></td><td>${esc(a.status)}</td><td>${esc(a.holder)}</td><td>service ${esc(a.service_due)}</td></tr>`).join("")}</table></section>`;

  const inboxBlock = `<section><h2>Inbox</h2>${
    inbox.length === 0
      ? '<p class="muted">Nothing yet.</p>'
      : `<ul>${inbox
          .slice(0, 8)
          .map((m) => `<li><b>${esc(m.title)}</b> ${esc(m.body)}</li>`)
          .join("")}</ul>`
  }</section>`;

  const auditBlock = manager
    ? `<section><h2>Audit trail</h2><table>${audit
        .slice(0, 15)
        .map(
          (a) =>
            `<tr><td>${esc(a.actor)}</td><td>${esc(a.action)}</td><td class="muted">${esc(a.subject)}</td></tr>`,
        )
        .join("")}</table></section>`
    : "";

  return layout(
    `${flash}${stats}${tasks}${approvals}${inboxBlock}${inventory}${equipment}${auditBlock}`,
    picker(input.as),
  );
}
