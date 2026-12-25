import { z } from "zod";
import {
  applyEvent,
  fromState,
  inChannel,
  lastOffset,
  seenBy,
  typingLabel,
  typingNow,
  unread,
  type Model,
} from "./model.js";
import {
  announceSchema,
  stateSchema,
  roomEventSchema,
  type Channel,
  type GuildState,
} from "./protocol.js";
import { connectRealtime } from "./realtime.js";

const TYPING_THROTTLE_MS = 3000;

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`missing #${id}`);
  return found as T;
}

async function api<S extends z.ZodType>(
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.infer<S>> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json: unknown = await res.json();
  if (!res.ok) throw new Error(z.object({ error: z.string() }).parse(json).error);
  return schema.parse(json);
}

async function start(): Promise<void> {
  let model: Model;
  let open: Channel = "general";
  let lastTyping = 0;

  const render = (): void => {
    const channels = el("channels");
    channels.replaceChildren(
      Object.assign(document.createElement("h2"), { textContent: "Channels" }),
    );
    for (const channel of model.channels) {
      const button = document.createElement("button");
      button.className = "channel";
      button.setAttribute("aria-current", String(channel === open));
      button.append(`# ${channel}`);
      const count = unread(model, channel);
      if (count > 0 && channel !== open) {
        button.append(
          Object.assign(document.createElement("span"), {
            className: "badge",
            textContent: String(count),
          }),
        );
      }
      button.addEventListener("click", () => {
        open = channel;
        markRead();
        render();
      });
      channels.append(button);
    }

    const list = el("messages");
    list.replaceChildren(
      ...inChannel(model, open).map((m) => {
        const li = document.createElement("li");
        li.append(
          Object.assign(document.createElement("span"), {
            className: "author",
            textContent: m.author,
          }),
          m.text,
          Object.assign(document.createElement("span"), {
            className: "meta",
            textContent: new Date(m.at).toLocaleTimeString(),
          }),
        );
        return li;
      }),
    );
    const seen = seenBy(model, open);
    if (seen.length > 0) {
      list.append(
        Object.assign(document.createElement("li"), {
          className: "meta",
          textContent: `Seen by ${seen.join(", ")}`,
        }),
      );
    }
    list.scrollTop = list.scrollHeight;

    const members = el("members");
    members.replaceChildren(
      Object.assign(document.createElement("h2"), { textContent: "Members" }),
    );
    for (const user of model.members) {
      const row = document.createElement("div");
      row.className = model.online.has(user) ? "member online" : "member";
      row.append(Object.assign(document.createElement("span"), { className: "dot" }), user);
      members.append(row);
    }
    el("typing").textContent = typingLabel(typingNow(model, Date.now()));
  };

  const markRead = (): void => {
    const offset = lastOffset(model, open);
    if (offset === null || offset <= (model.receipts.get(model.user) ?? -1)) return;
    model.receipts.set(model.user, offset);
    void api("/api/read", z.unknown(), { offset });
  };

  const reload = async (): Promise<void> => {
    const state: GuildState = await api("/api/state", stateSchema);
    const online = model.online;
    model = fromState(state);
    model.online = online;
    render();
  };

  const state = await api("/api/state", stateSchema);
  model = fromState(state);
  el("login").hidden = true;
  for (const id of ["channels", "chat", "members"]) el(id).hidden = false;

  // The server mints the connection token; it holds the API key, this page never does.
  const realtime = await connectRealtime({
    fetchToken: () => api("/api/token", z.unknown()),
    onError: (e) => console.error(e.message),
  });

  const room = realtime.subscribe(state.guild.room, {
    schema: roomEventSchema,
    onPublication: (p) => {
      applyEvent(model, p.data, p.offset, Date.now());
      if (p.data.type === "message" && p.data.channel === open) markRead();
      render();
    },
    onJoin: () => refreshPresence(),
    onLeave: () => refreshPresence(),
    // The first subscribe, and any resubscribe history could not cover, re-read the server's store.
    onSubscribed: (e) => {
      if (!e.recovered) void reload();
    },
  });
  const refreshPresence = (): void => {
    void room.presence().then((clients) => {
      model.online = new Set(clients.map((c) => c.userId));
      render();
    });
  };
  refreshPresence();

  realtime.subscribe(state.guild.announce, {
    schema: announceSchema,
    onPublication: (p) => {
      const banner = el("banner");
      banner.textContent = `${p.data.author}: ${p.data.text}`;
      banner.hidden = false;
    },
  });

  el<HTMLFormElement>("send-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = el<HTMLInputElement>("text");
    const text = input.value;
    input.value = "";
    void api("/api/messages", z.unknown(), { channel: open, text });
  });
  el<HTMLInputElement>("text").addEventListener("input", () => {
    if (Date.now() - lastTyping < TYPING_THROTTLE_MS) return;
    lastTyping = Date.now();
    void api("/api/typing", z.unknown(), {});
  });
  setInterval(render, 1000);
  markRead();
  render();
}

el<HTMLFormElement>("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = el<HTMLInputElement>("name").value.trim().toLowerCase();
  api("/api/login", z.unknown(), { name })
    .then(start)
    .catch((err: unknown) => {
      el("login-error").textContent = err instanceof Error ? err.message : String(err);
    });
});
