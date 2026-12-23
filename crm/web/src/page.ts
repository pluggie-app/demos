// Generated from ui.js.txt and page.css.txt by `npm run build:page`; do not edit.
export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hearth CRM</title><style>:root{--ink:#2b2420;--muted:#6f625a;--bg:#faf6f1;--card:#fff;--line:#e6dccf;--ember:#c4491c;--ember-d:#9c3714}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:var(--ink);background:var(--bg)}
h1,h2,h3{line-height:1.2}.brand{font-weight:700;color:var(--ember);letter-spacing:.02em;margin:0}
header{display:flex;gap:1rem;align-items:center;padding:.75rem 1.25rem;background:var(--card);border-bottom:1px solid var(--line);flex-wrap:wrap}
nav{display:flex;gap:.25rem;flex:1}nav button.on{background:var(--ember);color:#fff;border-color:var(--ember)}
.who{display:flex;gap:.5rem;align-items:center}#view{padding:1.25rem}
button,input,select,textarea{font:inherit;color:inherit;border:1px solid var(--line);border-radius:6px;padding:.4rem .6rem;background:#fff}
button{cursor:pointer}button:hover{border-color:var(--ember)}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible{outline:2px solid var(--ember);outline-offset:2px}
button.primary{background:var(--ember);color:#fff;border-color:var(--ember)}button.primary:hover{background:var(--ember-d)}
button.danger{color:#a00;border-color:#e0b4b4}button.link{border:0;background:none;padding:0;color:var(--ember-d);text-align:left;font-weight:600}
button:disabled{opacity:.5;cursor:not-allowed}
.board{display:grid;grid-template-columns:repeat(5,minmax(200px,1fr));gap:.75rem;overflow-x:auto;margin-top:1rem}
.col{background:#f1e9df;border-radius:8px;padding:.6rem;min-height:12rem}.col h2{font-size:.9rem;text-transform:capitalize;display:flex;justify-content:space-between;gap:.4rem;margin:.1rem 0 .6rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:.6rem;margin-bottom:.5rem;display:grid;gap:.35rem}.card select{width:100%}
.meta{color:var(--muted);font-size:.9rem}.chip{display:inline-block;margin-left:.4rem;padding:0 .5rem;border-radius:999px;background:#efe3d6;font-size:.8rem;font-weight:400}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin:.5rem 0}.row input{flex:1;min-width:8rem}
table{border-collapse:collapse;width:100%;background:var(--card)}th,td{text-align:left;padding:.5rem .6rem;border-bottom:1px solid var(--line)}
.narrow{max-width:30rem;margin:3rem auto;padding:0 1rem}.narrow label{display:grid;gap:.25rem;margin:.75rem 0}.narrow textarea{width:100%}
.lede{color:var(--muted)}.ok{padding:1rem;background:#e8f3e6;border-radius:8px}.foot{margin-top:2rem;color:var(--muted)}
.people{list-style:none;padding:0;display:grid;gap:.5rem}.people button{width:100%;text-align:left;padding:.7rem}
.slots{display:flex;gap:.4rem;flex-wrap:wrap;margin:.75rem 0}.slot[aria-pressed=true]{background:var(--ember);color:#fff;border-color:var(--ember)}
.drawer{border:1px solid var(--line);border-radius:10px;max-width:34rem;width:calc(100% - 2rem);padding:1.25rem}.drawer::backdrop{background:#0006}.drawer ul{padding-left:1.1rem}
.bars{display:grid;gap:.5rem;max-width:44rem}.bar{display:grid;grid-template-columns:7rem 1fr auto;gap:.6rem;align-items:center}.fill{height:1rem;background:var(--ember);border-radius:4px;min-width:2px}
.toast{position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);background:var(--ink);color:#fff;padding:.6rem 1rem;border-radius:8px}.toast.bad{background:#a00}
@media(max-width:700px){.board{grid-template-columns:repeat(5,80vw)}.bar{grid-template-columns:5rem 1fr}}
</style></head><body><div id="app"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><script>const $ = (s, r = document) => r.querySelector(s);
const h = (tag, props, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
};
const api = async (method, path, body) => {
  const res = await fetch("/api" + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || res.statusText), { code: out.code, status: res.status });
  return out;
};
const money = (n) => "$" + Number(n).toLocaleString("en-US");
const root = $("#app");
const toast = (msg, bad) => {
  const t = h("div", { class: "toast" + (bad ? " bad" : ""), role: "status" }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
};
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const WRITE = { viewer: [], rep: ["write", "move"], manager: ["write", "move", "delete"], admin: ["write", "move", "delete", "team"] };
let me = null, config = { turnstileSiteKey: "" };

function captcha(box) {
  const mount = () => window.turnstile.render(box, { sitekey: config.turnstileSiteKey, theme: "light" });
  if (window.turnstile) mount(); else { const t = setInterval(() => { if (window.turnstile) { clearInterval(t); mount(); } }, 100); }
  return () => (window.turnstile && window.turnstile.getResponse(box)) || "";
}

function publicShell(title, lede, body) {
  root.replaceChildren(h("main", { class: "narrow" }, h("p", { class: "brand" }, "Hearth CRM"), h("h1", null, title), h("p", { class: "lede" }, lede), body, h("p", { class: "foot" }, h("a", { href: "/" }, "Team sign-in"))));
}

function leadView() {
  const box = h("div");
  const f = h("form", { onsubmit: guard(async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const token = getToken();
    if (!token) throw new Error("Please complete the CAPTCHA.");
    const res = await fetch("/api/leads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answers: v, captchaToken: token }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Could not send your message.");
    f.replaceWith(h("p", { class: "ok", role: "status" }, "Thanks. A teammate will be in touch within a day."));
  }) },
    field("Name", "name", "text", true), field("Email", "email", "email", true), field("Phone", "phone", "tel"), field("Company", "company", "text"),
    h("label", null, "How can we help?", h("textarea", { name: "message", rows: "4" })), box, h("button", { class: "primary", type: "submit" }, "Send"));
  publicShell("Talk to sales", "Tell us a little about your team. A deal opens in our pipeline the moment you send this.", f);
  const getToken = captcha(box);
}

function field(label, name, type, required) {
  return h("label", null, label, h("input", { name, type, required: !!required, autocomplete: name }));
}

async function bookView() {
  const day = h("input", { type: "date", id: "day", min: new Date().toISOString().slice(0, 10) });
  const slots = h("div", { class: "slots", "aria-live": "polite" });
  let chosen = null;
  const box = h("div");
  const send = h("button", { class: "primary", type: "submit", disabled: true }, "Book this time");
  const form = h("form", { onsubmit: guard(async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    const token = getToken();
    if (!token) throw new Error("Please complete the CAPTCHA.");
    await api("POST", "/book", { name: v.name, email: v.email, start: chosen.start, end: chosen.end, captchaToken: token });
    form.replaceWith(h("p", { class: "ok", role: "status" }, "You are booked for " + new Date(chosen.start).toLocaleString() + ". We will send a reminder before the call."));
  }) }, field("Name", "name", "text", true), field("Email", "email", "email", true), box, send);
  day.addEventListener("change", guard(async () => {
    chosen = null; send.disabled = true;
    const { slots: list } = await api("GET", "/slots?date=" + day.value);
    slots.replaceChildren(...(list.length ? list.map((s) => h("button", { type: "button", class: "slot", onclick: (ev) => {
      chosen = s; send.disabled = false;
      slots.querySelectorAll(".slot").forEach((b) => b.setAttribute("aria-pressed", String(b === ev.currentTarget)));
    } }, new Date(s.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))) : [h("p", null, "Nothing free that day. Weekdays 09:00 to 17:00 (London) only.")]));
  }));
  publicShell("Book a 30-minute call", "Pick a day, then a time. We use London time.", h("div", null, h("label", null, "Day", day), slots, form));
  const getToken = captcha(box);
}

async function login() {
  const { members } = await api("GET", "/team/login");
  root.replaceChildren(h("main", { class: "narrow" }, h("p", { class: "brand" }, "Hearth CRM"), h("h1", null, "Team sign-in"),
    h("p", { class: "lede" }, "Demo only: pick a teammate to sign in as. Production uses Pluggie Auth."),
    h("ul", { class: "people" }, members.map((m) => h("li", null, h("button", { onclick: guard(async () => { await api("POST", "/session", { email: m.email }); start(); }) }, m.name, h("span", { class: "chip" }, m.role))))),
    h("p", { class: "foot" }, h("a", { href: "/lead" }, "Contact form"), " · ", h("a", { href: "/book" }, "Book a call"))));
}

const TABS = ["Pipeline", "Contacts", "Reports", "Inbox", "Team"];
async function shell(tab) {
  const can = (a) => WRITE[me.role].includes(a);
  const body = h("div", { id: "view" });
  root.replaceChildren(h("header", null, h("strong", { class: "brand" }, "Hearth CRM"),
    h("nav", null, TABS.filter((t) => t !== "Team" || can("team")).map((t) => h("button", { class: t === tab ? "on" : "", onclick: () => shell(t) }, t))),
    h("span", { class: "who" }, me.name, h("span", { class: "chip" }, me.role), h("button", { onclick: guard(async () => { await api("DELETE", "/session"); me = null; login(); }) }, "Sign out"))), body);
  await guard(async () => { await { Pipeline: pipeline, Contacts: contacts, Reports: reports, Inbox: inbox, Team: team }[tab](body, can); })();
}

async function pipeline(body, can) {
  const [{ stages, deals }, { contacts }] = await Promise.all([api("GET", "/pipeline"), api("GET", "/contacts")]);
  const who = new Map(contacts.map((c) => [c.id, c.name]));
  const add = can("write") ? h("form", { class: "row", onsubmit: guard(async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); await api("POST", "/deals", { title: v.title, value: Number(v.value || 0), contactId: v.contactId || undefined }); shell("Pipeline"); }) },
    h("input", { name: "title", placeholder: "New deal title", required: true }), h("input", { name: "value", type: "number", min: "0", placeholder: "Value" }),
    h("select", { name: "contactId" }, h("option", { value: "" }, "No contact"), contacts.map((c) => h("option", { value: c.id }, c.name))), h("button", { class: "primary" }, "Add deal")) : null;
  body.replaceChildren(add, h("div", { class: "board" }, stages.map((s) => {
    const col = deals.filter((d) => d.stage === s);
    return h("section", { class: "col" }, h("h2", null, s, h("span", { class: "chip" }, col.length + " · " + money(col.reduce((a, d) => a + d.value, 0)))),
      col.map((d) => h("article", { class: "card" }, h("button", { class: "link", onclick: () => detail(d, can) }, d.title), h("div", { class: "meta" }, money(d.value), d.contactId ? " · " + (who.get(d.contactId) || "") : ""),
        can("move") ? h("select", { "aria-label": "Move " + d.title, onchange: guard(async (e) => { await api("POST", "/deals/" + d.id + "/stage", { stage: e.target.value }); shell("Pipeline"); }) }, stages.map((x) => h("option", { value: x, selected: x === d.stage }, x))) : null)));
  })));
}

async function detail(deal, can) {
  const { activity, followups, attachments } = await api("GET", "/deals/" + deal.id);
  const dlg = h("dialog", { class: "drawer" });
  const reload = () => { dlg.close(); detail(deal, can); };
  dlg.append(h("h2", null, deal.title), h("p", { class: "meta" }, deal.stage + " · " + money(deal.value)),
    h("h3", null, "Follow-ups"), h("ul", null, followups.map((f) => h("li", null, f.dueAt + " · " + f.title + " (" + f.owner + ") ", f.status === "open" && can("write") ? h("button", { onclick: guard(async () => { await api("POST", "/followups/" + f.id + "/done"); reload(); }) }, "Done") : h("span", { class: "chip" }, f.status)))),
    can("write") ? h("form", { class: "row", onsubmit: guard(async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); await api("POST", "/deals/" + deal.id + "/followups", v); reload(); }) }, h("input", { name: "title", placeholder: "Follow up on…", required: true }), h("input", { name: "dueAt", type: "date", required: true }), h("button", null, "Add")) : null,
    h("h3", null, "Activity"), h("ul", null, activity.map((a) => h("li", null, h("span", { class: "chip" }, a.kind), " " + a.text))),
    can("write") ? h("form", { class: "row", onsubmit: guard(async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); await api("POST", "/deals/" + deal.id + "/notes", { text: v.text }); reload(); }) }, h("input", { name: "text", placeholder: "Add a note", required: true }), h("button", null, "Save")) : null,
    h("h3", null, "Attachments"), h("ul", null, attachments.map((a) => h("li", null, h("button", { class: "link", onclick: guard(async () => { const { url } = await api("GET", "/files/" + a.mediaId); window.open(url, "_blank", "noopener"); }) }, a.name)))),
    can("write") ? h("input", { type: "file", "aria-label": "Attach a file", onchange: guard(async (e) => { const file = e.target.files[0]; if (!file) return; if (file.size > 2000000) throw new Error("Files up to 2 MB."); const bytes = new Uint8Array(await file.arrayBuffer()); let bin = ""; bytes.forEach((b) => { bin += String.fromCharCode(b); }); await api("POST", "/deals/" + deal.id + "/attachments", { filename: file.name, contentType: file.type || "application/octet-stream", dataBase64: btoa(bin) }); reload(); }) }) : null,
    h("div", { class: "row" }, can("delete") ? h("button", { class: "danger", onclick: guard(async () => { await api("DELETE", "/deals/" + deal.id); dlg.close(); shell("Pipeline"); }) }, "Delete deal") : null, h("button", { onclick: () => dlg.close() }, "Close")));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function contacts(body, can) {
  const [{ contacts: cs }, { companies }] = await Promise.all([api("GET", "/contacts"), api("GET", "/companies")]);
  const co = new Map(companies.map((c) => [c.id, c.name]));
  body.replaceChildren(
    can("write") ? h("form", { class: "row", onsubmit: guard(async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); await api("POST", "/contacts", { name: v.name, email: v.email, companyId: v.companyId || undefined }); shell("Contacts"); }) },
      h("input", { name: "name", placeholder: "Name", required: true }), h("input", { name: "email", type: "email", placeholder: "Email", required: true }),
      h("select", { name: "companyId" }, h("option", { value: "" }, "No company"), companies.map((c) => h("option", { value: c.id }, c.name))), h("button", { class: "primary" }, "Add contact")) : null,
    h("table", null, h("thead", null, h("tr", null, ["Name", "Email", "Company", "Status"].map((t) => h("th", null, t)))),
      h("tbody", null, cs.map((c) => h("tr", null, h("td", null, c.name), h("td", null, c.email || ""), h("td", null, co.get(c.companyId) || ""), h("td", null, h("span", { class: "chip" }, c.lifecycle)))))));
}

async function reports(body) {
  const { pipeline: p, followups } = await api("GET", "/reports");
  const max = Math.max(1, ...p.map((r) => r.value));
  body.replaceChildren(h("h2", null, "Pipeline value by stage"), h("div", { class: "bars" }, p.map((r) => h("div", { class: "bar" }, h("span", null, r.stage), h("div", { class: "fill", style: "width:" + Math.round((r.value / max) * 100) + "%" }), h("span", null, money(r.value) + " · " + r.deals + " deals")))),
    h("h2", null, "Open follow-ups per owner"), h("ul", null, followups.map((f) => h("li", null, f.owner + ": " + f.open))));
}

async function inbox(body) {
  const { items, unread } = await api("GET", "/inbox");
  body.replaceChildren(h("h2", null, "Inbox", h("span", { class: "chip" }, unread + " unread")), items.length ? h("ul", null, items.map((i) => h("li", null, h("strong", null, i.title || ""), " " + (i.body || "")))) : h("p", null, "Nothing yet. Follow-up and meeting reminders land here."));
}

async function team(body) {
  const { team: t } = await api("GET", "/team");
  body.replaceChildren(h("h2", null, "Roles"), h("table", null, h("tbody", null, t.map((r) => h("tr", null, h("td", null, r.member.name), h("td", null, r.member.email),
    h("td", null, h("select", { "aria-label": "Role of " + r.member.name, onchange: guard(async (e) => { await api("PUT", "/team/" + r.id, { role: e.target.value }); toast("Role updated"); }) }, ["admin", "manager", "rep", "viewer"].map((x) => h("option", { value: x, selected: x === r.member.role }, x)))))))));
}

async function start() {
  config = await api("GET", "/config");
  const path = location.pathname;
  if (path === "/lead") return leadView();
  if (path === "/book") return bookView();
  try { me = (await api("GET", "/me")).member; shell("Pipeline"); } catch { login(); }
}
start();
</script></body></html>`;
