// Wayfare: one small SPA over the Worker's /api. Every call is the ride API; no Pluggie token here.
const RIDERS = [
  { id: "amira", name: "Amira" },
  { id: "omar", name: "Omar" },
  { id: "layla", name: "Layla" },
];
const BOUNDS = { w: 55.1, e: 55.4, s: 25.04, n: 25.28 };
const fils = (n) => `${(n / 100).toFixed(2)} AED`;
const project = ({ lat, lng }) => ({
  x: ((lng - BOUNDS.w) / (BOUNDS.e - BOUNDS.w)) * 800,
  y: ((BOUNDS.n - lat) / (BOUNDS.n - BOUNDS.s)) * 520,
});
const NS = "http://www.w3.org/2000/svg";

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg, err = false) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = `toast show${err ? " err" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = "toast"), 3500);
}
const guard =
  (fn) =>
  async (...a) => {
    try {
      await fn(...a);
    } catch (e) {
      toast(e.message, true);
    }
  };

const state = {
  view: localStorage.getItem("wf.view") ?? "rider",
  config: null,
  rider: localStorage.getItem("wf.rider") ?? "amira",
  driver: localStorage.getItem("wf.driver") ?? "khalid",
  pickup: "marina",
  drop: "downtown",
  tier: "economy",
  quotes: null,
  trip: null,
  drivers: [],
  rated: false,
  driving: null,
};

// ---- map ---------------------------------------------------------------
function drawMap() {
  const map = document.getElementById("map");
  map.replaceChildren(
    s(
      "defs",
      {},
      s(
        "linearGradient",
        { id: "sea", x1: 0, y1: 0, x2: 1, y2: 1 },
        s("stop", { offset: 0, "stop-color": "#bfe3f0" }),
        s("stop", { offset: 1, "stop-color": "#dff1f7" }),
      ),
    ),
    s("rect", { width: 800, height: 520, fill: "var(--land)" }),
    s("polygon", { points: "0,0 560,0 430,100 300,230 150,350 60,420 0,445", fill: "url(#sea)" }),
    s("path", {
      d: "M0,445 L60,420 L150,350 L300,230 L430,100 L560,0",
      fill: "none",
      stroke: "#8fc3d6",
      "stroke-width": 2,
    }),
  );
  for (let i = 1; i < 8; i++)
    map.append(
      s("line", {
        x1: i * 100,
        y1: 0,
        x2: i * 100 - 140,
        y2: 520,
        stroke: "#e4dccb",
        "stroke-width": 1,
      }),
    );
  for (let i = 1; i < 6; i++)
    map.append(
      s("line", {
        x1: 0,
        y1: i * 90,
        x2: 800,
        y2: i * 90 - 60,
        stroke: "#e4dccb",
        "stroke-width": 1,
      }),
    );
  for (const p of state.config?.places ?? []) {
    const { x, y } = project(p);
    map.append(
      s("circle", { cx: x, cy: y, r: 3.5, fill: "#7a8a93" }),
      s("text", { x: x + 7, y: y + 4, "font-size": 11, fill: "#51616a" }, p.name),
    );
  }
  const t = state.trip?.data;
  if (t) {
    const a = project({ lat: t.pickup_lat, lng: t.pickup_lng });
    const b = project({ lat: t.drop_lat, lng: t.drop_lng });
    map.append(
      s("line", {
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        stroke: "#0f766e",
        "stroke-width": 3,
        "stroke-dasharray": "7 6",
      }),
      s("circle", { cx: a.x, cy: a.y, r: 8, fill: "#0f766e" }),
      s("rect", { x: b.x - 7, y: b.y - 7, width: 14, height: 14, fill: "#0b1f2a" }),
    );
  }
  for (const d of state.drivers) {
    if (d.lat == null || d.lng == null) continue;
    const { x, y } = project(d);
    const mine = state.trip?.data.driver_id === d.handle && state.trip.data.status !== "requested";
    map.append(
      s(
        "g",
        { class: "car", style: `transform:translate(${x}px,${y}px)` },
        s("rect", {
          x: -9,
          y: -6,
          width: 18,
          height: 12,
          rx: 4,
          fill: mine ? "#f59e0b" : "#0f766e",
          stroke: "#fff",
          "stroke-width": 2,
        }),
        s("title", {}, `${d.name}, ${d.vehicle}`),
      ),
    );
  }
}

// ---- rider -------------------------------------------------------------
const STEPS = ["requested", "accepted", "arrived", "in_progress", "completed"];
const LABEL = {
  requested: "Looking for a driver",
  accepted: "Driver on the way",
  arrived: "Driver has arrived",
  in_progress: "On trip",
  completed: "Trip complete",
  cancelled: "Cancelled",
  expired: "No driver found",
};
const place = (id) => state.config.places.find((p) => p.id === id);
const stop = (id) => {
  const p = place(id);
  return { label: p.name, lat: p.lat, lng: p.lng };
};

async function loadQuotes() {
  if (state.pickup === state.drop) {
    state.quotes = null;
    return;
  }
  state.quotes = await api("POST", "/estimate", {
    pickup: place(state.pickup),
    drop: place(state.drop),
  });
}

async function renderRider() {
  const rider = RIDERS.find((r) => r.id === state.rider);
  const panel = document.getElementById("panel");
  const t = state.trip;
  const active =
    t &&
    !["cancelled", "expired"].includes(t.data.status) &&
    !(t.data.status === "completed" && t.data.payment_id && state.rated);
  const who = h(
    "div",
    { class: "card" },
    h("label", { for: "rider" }, "Riding as"),
    h(
      "select",
      {
        id: "rider",
        onchange: guard(async (e) => {
          state.rider = e.target.value;
          localStorage.setItem("wf.rider", state.rider);
          state.trip = null;
          state.rated = false;
          await refresh();
        }),
      },
      RIDERS.map((r) => h("option", { value: r.id, selected: r.id === state.rider }, r.name)),
    ),
  );
  if (!active) {
    const opts = (cur) =>
      state.config.places.map((p) => h("option", { value: p.id, selected: p.id === cur }, p.name));
    const near = state.drivers.filter((d) => d.status === "online").length;
    panel.replaceChildren(
      who,
      h(
        "div",
        { class: "card" },
        h("h2", {}, "Where to?"),
        t && ["cancelled", "expired"].includes(t.data.status)
          ? h("p", { class: "pill bad" }, LABEL[t.data.status])
          : null,
        h("label", { for: "pickup" }, "Pickup"),
        h(
          "select",
          {
            id: "pickup",
            onchange: guard(async (e) => {
              state.pickup = e.target.value;
              await loadQuotes();
              renderRider();
            }),
          },
          opts(state.pickup),
        ),
        h("label", { for: "drop" }, "Drop-off"),
        h(
          "select",
          {
            id: "drop",
            onchange: guard(async (e) => {
              state.drop = e.target.value;
              await loadQuotes();
              renderRider();
            }),
          },
          opts(state.drop),
        ),
        h(
          "p",
          { class: "muted" },
          `${near} drivers online. Surge ${state.config.surge.toFixed(1)}x.`,
        ),
        state.quotes
          ? h(
              "div",
              { class: "tiers" },
              Object.entries(state.config.tiers).map(([k, v]) => {
                const q = state.quotes[k];
                return h(
                  "button",
                  {
                    class: "tier",
                    "aria-pressed": state.tier === k,
                    onclick: () => {
                      state.tier = k;
                      renderRider();
                    },
                  },
                  h(
                    "span",
                    {},
                    v.label,
                    h(
                      "small",
                      {},
                      `${q.distanceKm} km, about ${q.durationMin} min, up to ${v.seats} riders`,
                    ),
                  ),
                  h("span", { class: "price" }, fils(q.fare)),
                );
              }),
            )
          : h("p", { class: "muted" }, "Pick two different places for a fare."),
        h(
          "div",
          { class: "row" },
          h(
            "button",
            {
              class: "btn",
              disabled: !state.quotes,
              onclick: guard(async () => {
                state.rated = false;
                state.trip = await api("POST", "/trips", {
                  rider: rider,
                  pickup: stop(state.pickup),
                  drop: stop(state.drop),
                  tier: state.tier,
                });
                toast(
                  state.trip.data.status === "requested"
                    ? "Ride requested"
                    : LABEL[state.trip.data.status],
                );
                await refresh();
              }),
            },
            "Request ride",
          ),
        ),
      ),
    );
    return;
  }
  const d = t.data;
  const drv = state.drivers.find((x) => x.handle === d.driver_id);
  const idx = STEPS.indexOf(d.status);
  const card = h(
    "div",
    { class: "card" },
    h("h2", {}, LABEL[d.status]),
    h(
      "div",
      { class: "steps" },
      STEPS.map((_, i) => h("i", { class: i <= idx ? "on" : "" })),
    ),
    h("p", {}, `${d.pickup_label} to ${d.drop_label}`),
    h(
      "p",
      { class: "muted" },
      `${fils(d.fare_final ?? d.fare_estimate)} (surge ${d.surge.toFixed(1)}x), ${d.distance_km} km`,
    ),
    drv && d.status !== "requested"
      ? h(
          "p",
          {},
          h("b", {}, d.driver_name),
          ` - ${drv.vehicle}, ${drv.plate}, rated ${drv.rating ?? "new"}`,
        )
      : d.status === "requested"
        ? h(
            "p",
            { class: "muted" },
            d.driver_id
              ? "Offer sent to the nearest driver. It re-routes if they do not answer."
              : "",
          )
        : null,
    d.status === "in_progress"
      ? h("p", { class: "muted" }, `${Math.round((d.progress ?? 0) * 100)}% of the way`)
      : null,
  );
  const actions = h("div", { class: "row" });
  if (["requested", "accepted", "arrived"].includes(d.status)) {
    actions.append(
      h(
        "button",
        {
          class: "btn danger",
          onclick: guard(async () => {
            state.trip = await api("POST", `/trips/${t.id}/cancel`, { rider_id: state.rider });
            await refresh();
          }),
        },
        "Cancel",
      ),
    );
  }
  if (d.status === "completed" && !d.payment_id) {
    actions.append(
      h(
        "button",
        {
          class: "btn",
          onclick: guard(async () => {
            state.trip = await api("POST", `/trips/${t.id}/pay`, { rider_id: state.rider });
            toast("Paid (test mode)");
            await refresh();
          }),
        },
        `Pay ${fils(d.fare_final ?? d.fare_estimate)}`,
      ),
    );
  }
  card.append(actions);
  const blocks = [who, card];
  if (d.status === "completed" && d.payment_id && !state.rated) {
    let stars = 5;
    const row = h("div", { class: "stars" });
    const paint = () =>
      row.replaceChildren(
        ...[1, 2, 3, 4, 5].map((n) =>
          h(
            "button",
            {
              class: n <= stars ? "on" : "",
              "aria-label": `${n} stars`,
              onclick: () => {
                stars = n;
                paint();
              },
            },
            "★",
          ),
        ),
      );
    paint();
    const comment = h("input", {
      type: "text",
      placeholder: "Say something nice (optional)",
      "aria-label": "Comment",
    });
    blocks.push(
      h(
        "div",
        { class: "card" },
        h("h2", {}, `Rate ${d.driver_name}`),
        row,
        comment,
        h(
          "div",
          { class: "row" },
          h(
            "button",
            {
              class: "btn",
              onclick: guard(async () => {
                const r = await api("POST", `/trips/${t.id}/rate`, {
                  rider_id: state.rider,
                  stars,
                  comment: comment.value || undefined,
                });
                state.rated = true;
                toast(`Thanks. ${d.driver_name} is now ${r.rating}`);
                await refresh();
              }),
            },
            "Send rating",
          ),
        ),
      ),
    );
  }
  if (d.chat_id && ["accepted", "arrived", "in_progress"].includes(d.status))
    blocks.push(await chatCard(t, `rider:${state.rider}`));
  panel.replaceChildren(...blocks);
}

async function chatCard(trip, userId) {
  const msgs = await api("GET", `/trips/${trip.id}/messages`).catch(() => []);
  const input = h("input", { type: "text", placeholder: "Message", "aria-label": "Message" });
  const send = guard(async () => {
    if (!input.value) return;
    await api("POST", `/trips/${trip.id}/say`, { user_id: userId, body: input.value });
    await refresh();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") send();
  });
  return h(
    "div",
    { class: "card" },
    h("h2", {}, "Chat"),
    h(
      "div",
      { class: "chat" },
      msgs.length
        ? msgs.map((m) =>
            h("div", {}, h("b", {}, `${(m.senderId ?? "").split(":")[1] ?? "?"}: `), m.body),
          )
        : h("span", { class: "muted" }, "No messages yet."),
    ),
    input,
    h("div", { class: "row" }, h("button", { class: "btn ghost", onclick: send }, "Send")),
  );
}

// ---- driver ------------------------------------------------------------
const NEXT_ACTION = {
  accepted: ["arrive", "I have arrived"],
  arrived: ["start", "Start trip"],
  in_progress: ["complete", "Complete trip"],
};

function stopDriving() {
  clearInterval(state.driving);
  state.driving = null;
}

function startDriving(trip) {
  stopDriving();
  const me = state.drivers.find((x) => x.handle === state.driver);
  let at = { lat: me.lat, lng: me.lng };
  state.driving = setInterval(
    guard(async () => {
      const d = trip.data;
      const target =
        d.status === "in_progress"
          ? { lat: d.drop_lat, lng: d.drop_lng }
          : { lat: d.pickup_lat, lng: d.pickup_lng };
      const dLat = target.lat - at.lat,
        dLng = target.lng - at.lng;
      const dist = Math.hypot(dLat, dLng);
      const step = 0.012;
      at =
        dist <= step
          ? target
          : { lat: at.lat + (dLat / dist) * step, lng: at.lng + (dLng / dist) * step };
      state.trip = await api("POST", `/trips/${trip.id}/position`, {
        driver: state.driver,
        lat: at.lat,
        lng: at.lng,
      });
      if (dist <= step) {
        stopDriving();
        toast("Reached the stop");
      }
      await refresh(false);
    }),
    1500,
  );
}

async function renderDriver() {
  const panel = document.getElementById("panel");
  const me = state.drivers.find((x) => x.handle === state.driver);
  const trips = await api("GET", `/drivers/${state.driver}/trips`);
  const mine = trips.find((x) => x.data.status !== "requested");
  const offers = trips.filter((x) => x.data.status === "requested");
  state.trip = mine ?? offers[0] ?? null;
  const who = h(
    "div",
    { class: "card" },
    h("label", { for: "driver" }, "Driving as"),
    h(
      "select",
      {
        id: "driver",
        onchange: guard(async (e) => {
          stopDriving();
          state.driver = e.target.value;
          localStorage.setItem("wf.driver", state.driver);
          await refresh();
        }),
      },
      state.drivers.map((x) =>
        h(
          "option",
          { value: x.handle, selected: x.handle === state.driver },
          `${x.name} (${x.tier})`,
        ),
      ),
    ),
    h(
      "p",
      { class: "muted" },
      me
        ? `${me.vehicle}, ${me.plate}. ${me.trip_count ?? 0} trips, rated ${me.rating ?? "new"}.`
        : "",
    ),
    h(
      "div",
      { class: "row" },
      h("span", { class: `pill ${me?.status === "online" ? "" : "warn"}` }, me?.status ?? "?"),
      me?.status !== "busy"
        ? h(
            "button",
            {
              class: "btn ghost",
              onclick: guard(async () => {
                await api("POST", `/drivers/${state.driver}/online`, {
                  online: me.status !== "online",
                  at: { lat: me.lat ?? 25.2, lng: me.lng ?? 55.27 },
                });
                await refresh();
              }),
            },
            me?.status === "online" ? "Go offline" : "Go online",
          )
        : null,
    ),
  );
  const blocks = [who];
  for (const o of offers) {
    const d = o.data;
    blocks.push(
      h(
        "div",
        { class: "card" },
        h("h2", {}, "New ride request"),
        h("p", {}, `${d.rider_name}: ${d.pickup_label} to ${d.drop_label}`),
        h("p", { class: "muted" }, `${d.distance_km} km, ${fils(d.fare_estimate)}`),
        h(
          "div",
          { class: "row" },
          h(
            "button",
            {
              class: "btn",
              onclick: guard(async () => {
                await api("POST", `/trips/${o.id}/accept`, { driver: state.driver });
                toast("Ride accepted");
                await refresh();
              }),
            },
            "Accept",
          ),
          h(
            "button",
            {
              class: "btn ghost",
              onclick: guard(async () => {
                await api("POST", `/trips/${o.id}/decline`, { driver: state.driver });
                await refresh();
              }),
            },
            "Decline",
          ),
        ),
      ),
    );
  }
  if (mine) {
    const d = mine.data;
    const [op, text] = NEXT_ACTION[d.status] ?? [];
    blocks.push(
      h(
        "div",
        { class: "card" },
        h("h2", {}, LABEL[d.status]),
        h("p", {}, `${d.rider_name}: ${d.pickup_label} to ${d.drop_label}`),
        h(
          "p",
          { class: "muted" },
          `You earn ${fils(Math.round((d.fare_final ?? d.fare_estimate) * 0.8))}`,
        ),
        h(
          "div",
          { class: "row" },
          ["accepted", "in_progress"].includes(d.status)
            ? h(
                "button",
                { class: "btn ghost", onclick: () => startDriving(mine) },
                state.driving ? "Driving..." : "Auto-drive to the stop",
              )
            : null,
          op
            ? h(
                "button",
                {
                  class: "btn",
                  onclick: guard(async () => {
                    stopDriving();
                    await api("POST", `/trips/${mine.id}/${op}`, { driver: state.driver });
                    await refresh();
                  }),
                },
                text,
              )
            : null,
        ),
      ),
    );
    if (d.chat_id) blocks.push(await chatCard(mine, `driver:${state.driver}`));
  } else if (!offers.length)
    blocks.push(
      h(
        "div",
        { class: "card muted" },
        me?.status === "online"
          ? "Waiting for ride requests. Request one as a rider in another tab."
          : "Go online to receive requests.",
      ),
    );
  const inbox = await api("GET", `/inbox/driver:${state.driver}`).catch(() => []);
  blocks.push(
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Notifications"),
      inbox.length
        ? inbox
            .slice(0, 5)
            .map((m) => h("p", { class: "muted" }, h("b", {}, m.title ?? ""), " ", m.body ?? ""))
        : h("p", { class: "muted" }, "Nothing yet."),
    ),
  );
  panel.replaceChildren(...blocks);
}

// ---- admin -------------------------------------------------------------
async function renderAdmin() {
  const [trips, payouts] = await Promise.all([
    api("GET", "/admin/trips"),
    api("GET", "/admin/payouts"),
  ]);
  const panel = document.getElementById("panel");
  const earned = payouts.drivers.reduce((n, d) => n + d.earned, 0);
  state.trip = null;
  panel.replaceChildren(
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Payouts"),
      h(
        "p",
        { class: "muted" },
        `Drivers ${fils(earned)}, platform fees ${fils(payouts.platform)}. Surge now ${state.config.surge.toFixed(1)}x.`,
      ),
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", {}, "Driver"),
            h("th", { class: "num" }, "Trips"),
            h("th", { class: "num" }, "Earned"),
          ),
        ),
        h(
          "tbody",
          {},
          payouts.drivers.map((d) =>
            h(
              "tr",
              {},
              h("td", {}, d.name),
              h("td", { class: "num" }, d.trips),
              h("td", { class: "num" }, fils(d.earned)),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Trips"),
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", {}, "Rider"),
            h("th", {}, "Route"),
            h("th", {}, "Status"),
            h("th", { class: "num" }, "Fare"),
          ),
        ),
        h(
          "tbody",
          {},
          trips.slice(0, 15).map((t) =>
            h(
              "tr",
              {},
              h("td", {}, t.data.rider_name ?? t.data.rider_id),
              h("td", {}, `${t.data.pickup_label} to ${t.data.drop_label}`),
              h(
                "td",
                {},
                h(
                  "span",
                  {
                    class: `pill ${["cancelled", "expired"].includes(t.data.status) ? "bad" : ""}`,
                  },
                  t.data.status + (t.data.payment_id ? " / paid" : ""),
                ),
              ),
              h("td", { class: "num" }, fils(t.data.fare_final ?? t.data.fare_estimate)),
            ),
          ),
        ),
      ),
    ),
  );
}

// ---- shell -------------------------------------------------------------
async function refresh(full = true) {
  const [trip, drivers, config] = await Promise.all([
    state.trip && state.view === "rider" ? api("GET", `/trips/${state.trip.id}`) : state.trip,
    api("GET", "/drivers"),
    full || !state.config ? api("GET", "/config") : state.config,
  ]);
  state.trip = trip;
  state.drivers = drivers;
  state.config = config;
  drawMap();
  if (state.view === "rider") await renderRider();
  else if (state.view === "driver") await renderDriver();
  else await renderAdmin();
}

for (const b of document.querySelectorAll("nav button")) {
  b.addEventListener(
    "click",
    guard(async () => {
      stopDriving();
      state.view = b.dataset.view;
      localStorage.setItem("wf.view", state.view);
      for (const x of document.querySelectorAll("nav button"))
        x.setAttribute("aria-selected", String(x === b));
      state.trip = null;
      await refresh();
    }),
  );
  b.setAttribute("aria-selected", String(b.dataset.view === state.view));
}

guard(async () => {
  document
    .getElementById("panel")
    .replaceChildren(h("div", { class: "card muted" }, "Loading Wayfare..."));
  const [config, mine] = await Promise.all([
    api("GET", "/config"),
    api("GET", `/riders/${state.rider}/trips`),
  ]);
  state.config = config;
  await loadQuotes();
  const open = mine.find((t) =>
    ["requested", "accepted", "arrived", "in_progress"].includes(t.data.status),
  );
  if (open && state.view === "rider") state.trip = open;
  await refresh();
  setInterval(
    guard(() => {
      const a = document.activeElement;
      if (
        !document.hidden &&
        !state.driving &&
        !(a && a.matches("input,select") && document.getElementById("panel").contains(a))
      )
        return refresh(false);
    }),
    2500,
  );
})();
