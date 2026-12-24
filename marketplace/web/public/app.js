// Loomhaven front end: hash-routed pages over the Worker's /api. All text goes in as text nodes, never HTML.
import { createMembership } from "/membership.js";

const main = document.getElementById("main");
const actions = document.getElementById("actions");
const toastEl = document.getElementById("toast");
const money = (c) => `$${(c / 100).toFixed(2)}`;

let session = null;
let wishes = new Set();

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function toast(text) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  setTimeout(() => toastEl.classList.remove("show"), 2500);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method ?? "GET",
    headers: opts.body ? { "content-type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `request failed (${res.status})`);
  return data;
}

const stars = (r) =>
  r
    ? h(
        "span",
        { class: "stars", title: `${r.average} of 5` },
        `${"★".repeat(Math.round(r.average))}${"☆".repeat(5 - Math.round(r.average))} (${r.count})`,
      )
    : null;

function renderActions() {
  actions.replaceChildren(
    h("a", { class: "chip", href: "#/wishlist" }, `♡ ${wishes.size}`),
    h("a", { class: "chip", href: "#/cart" }, "Cart"),
    session
      ? [
          h("a", { class: "chip", href: "#/account" }, "Account"),
          h("a", { class: "chip", href: "#/orders" }, "Orders"),
          h("a", { class: "chip", href: "#/inbox" }, "Inbox"),
          h("button", { class: "chip", onclick: signOut }, `Sign out (${session.name})`),
        ]
      : h("a", { class: "chip", href: "#/signin" }, "Sign in"),
  );
}

async function signOut() {
  await api("/api/session", { method: "DELETE" });
  session = null;
  wishes = new Set();
  renderActions();
  location.hash = "#/";
}

async function loadSession() {
  session = (await api("/api/me")).session;
  wishes = session ? new Set((await api("/api/wishlist")).handles) : new Set();
  renderActions();
}

function needSignIn() {
  main.replaceChildren(
    h(
      "div",
      { class: "empty" },
      h("p", {}, "Sign in to continue."),
      h("a", { class: "btn", href: "#/signin" }, "Sign in"),
    ),
  );
}

function card(p) {
  const wish = h(
    "button",
    {
      class: "icon wish",
      "aria-label": wishes.has(p.handle)
        ? `Remove ${p.title} from wishlist`
        : `Add ${p.title} to wishlist`,
      "aria-pressed": String(wishes.has(p.handle)),
      onclick: async () => {
        if (!session) return void (location.hash = "#/signin");
        wishes = new Set((await api(`/api/wishlist/${p.handle}`, { method: "POST" })).handles);
        renderActions();
        wish.textContent = wishes.has(p.handle) ? "♥" : "♡";
        wish.setAttribute("aria-pressed", String(wishes.has(p.handle)));
      },
    },
    wishes.has(p.handle) ? "♥" : "♡",
  );
  return h(
    "article",
    { class: "card" },
    h(
      "a",
      { class: "cover", href: `#/product/${p.handle}` },
      h("img", { src: p.image, alt: p.title, loading: "lazy", width: 480, height: 360 }),
      h(
        "div",
        { class: "info" },
        h("span", { class: "vendor" }, p.vendor.replace(/-/g, " ")),
        h("h3", {}, p.title),
        h("span", { class: "price" }, `from ${money(p.priceFrom)}`),
        stars(p.rating),
      ),
    ),
    wish,
  );
}

async function home() {
  const [{ pages }, { products }] = await Promise.all([
    api("/api/pages"),
    api("/api/products?sort=featured"),
  ]);
  const page = pages.find((x) => x.slug === "/");
  main.replaceChildren(
    h(
      "section",
      { class: "hero" },
      h("h1", {}, page?.title ?? "Made by hand"),
      h("p", {}, page?.description ?? ""),
      h("a", { class: "btn", href: "#/shop" }, "Browse the shop"),
    ),
    h("h2", {}, "Fresh from the workshops"),
    h("div", { class: "grid" }, products.slice(0, 8).map(card)),
    page
      ? h(
          "div",
          { class: "prose panel" },
          page.body.split("\n\n").map((t) => h("p", {}, t)),
        )
      : null,
  );
}

const FACET_LABEL = { vendor: "Maker", kind: "Category", material: "Material" };

async function shop(params) {
  const qs = new URLSearchParams(params);
  const data = await api(`/api/products?${qs}`);
  const go = (patch) => {
    const next = new URLSearchParams(qs);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    location.hash = `#/shop?${next}`;
  };
  const facet = (key) =>
    h(
      "div",
      {},
      h("h3", {}, FACET_LABEL[key]),
      h(
        "div",
        { class: "opts" },
        data.facets[key].map((f) =>
          h(
            "label",
            {},
            h("input", {
              type: "checkbox",
              style: "width:auto",
              checked: qs.get(key) === f.value,
              onchange: (e) => go({ [key]: e.target.checked ? f.value : "" }),
            }),
            `${key === "vendor" ? f.value.replace(/-/g, " ") : f.value} (${f.count})`,
          ),
        ),
      ),
    );
  const search = h("input", {
    type: "search",
    placeholder: "Search ceramics, wool, brass…",
    "aria-label": "Search",
    value: qs.get("q") ?? "",
  });
  const sort = h(
    "select",
    { "aria-label": "Sort", onchange: (e) => go({ sort: e.target.value }) },
    [
      ["featured", "Featured"],
      ["price-asc", "Price: low to high"],
      ["price-desc", "Price: high to low"],
      ["name", "Name"],
    ].map(([v, t]) => h("option", { value: v, selected: (qs.get("sort") ?? "featured") === v }, t)),
  );
  const min = h("input", {
    type: "number",
    min: 0,
    placeholder: "Min $",
    "aria-label": "Minimum price in dollars",
    value: qs.get("min") ? Number(qs.get("min")) / 100 : "",
  });
  const max = h("input", {
    type: "number",
    min: 0,
    placeholder: "Max $",
    "aria-label": "Maximum price in dollars",
    value: qs.get("max") ? Number(qs.get("max")) / 100 : "",
  });
  const cents = (el) => (el.value === "" ? "" : String(Math.round(Number(el.value) * 100)));
  main.replaceChildren(
    h("h1", {}, "Shop"),
    h(
      "div",
      { class: "shop" },
      h(
        "aside",
        { class: "facets", "aria-label": "Filters" },
        ["kind", "vendor", "material"].map(facet),
        h(
          "div",
          {},
          h("h3", {}, "Price"),
          h("div", { class: "price-range" }, min, max),
          h(
            "button",
            { class: "chip", onclick: () => go({ min: cents(min), max: cents(max) }) },
            "Apply",
          ),
        ),
        h("a", { href: "#/shop" }, "Clear filters"),
      ),
      h(
        "section",
        {},
        h(
          "form",
          {
            class: "toolbar",
            onsubmit: (e) => {
              e.preventDefault();
              go({ q: search.value });
            },
          },
          search,
          sort,
          h("button", { class: "btn", type: "submit" }, "Search"),
        ),
        h("p", { class: "muted" }, `${data.products.length} of ${data.total} pieces`),
        data.products.length
          ? h("div", { class: "grid" }, data.products.map(card))
          : h("p", { class: "empty" }, "Nothing matches. Try clearing a filter."),
      ),
    ),
  );
}

async function productPage(handle) {
  const d = await api(`/api/products/${handle}`);
  const p = d.product;
  const selects = p.options.map((o) =>
    h(
      "select",
      { id: `opt-${o.name}`, onchange: refresh },
      o.values.map((v) => h("option", { value: v }, v)),
    ),
  );
  const price = h("p", { class: "price" });
  const stock = h("p", { class: "muted" });
  const qty = h("input", {
    type: "number",
    min: 1,
    max: 20,
    value: 1,
    id: "qty",
    style: "width:5rem",
  });
  const add = h("button", { class: "btn", onclick: addToCart }, "Add to cart");
  const pick = () => {
    const chosen = Object.fromEntries(p.options.map((o, i) => [o.name, selects[i].value]));
    return d.variants.find((v) => p.options.every((o) => v.options[o.name] === chosen[o.name]));
  };
  function refresh() {
    const v = pick();
    price.textContent = v ? money(v.price) : "";
    stock.textContent = v
      ? v.available > 0
        ? `${v.available} in stock`
        : "Sold out"
      : "Unavailable";
    add.disabled = !v || v.available < 1;
  }
  async function addToCart() {
    if (!session) return void (location.hash = "#/signin");
    await api("/api/cart/add", {
      method: "POST",
      body: { sku: pick().code, qty: Number(qty.value) },
    });
    toast("Added to your cart");
  }
  main.replaceChildren(
    h("p", {}, h("a", { href: "#/shop" }, "← Back to shop")),
    h(
      "div",
      { class: "product" },
      h("img", { src: p.image, alt: p.title, width: 480, height: 360 }),
      h(
        "div",
        {},
        h("p", { class: "muted" }, `${p.vendor.replace(/-/g, " ")} · ${p.kind} · ${p.material}`),
        h("h1", {}, p.title),
        stars(d.rating),
        h("p", {}, p.description),
        p.options.map((o, i) =>
          h("div", { class: "field" }, h("label", { for: `opt-${o.name}` }, o.name), selects[i]),
        ),
        price,
        stock,
        h(
          "div",
          { class: "row" },
          h("div", { class: "field" }, h("label", { for: "qty" }, "Quantity"), qty),
          add,
          h(
            "button",
            {
              class: "btn ghost",
              onclick: async () => {
                if (!session) return void (location.hash = "#/signin");
                wishes = new Set(
                  (await api(`/api/wishlist/${handle}`, { method: "POST" })).handles,
                );
                renderActions();
                toast(wishes.has(handle) ? "Saved to your wishlist" : "Removed from your wishlist");
              },
            },
            "♡ Wishlist",
          ),
        ),
      ),
    ),
    h(
      "section",
      {},
      h("h2", {}, `Reviews (${d.reviews.length})`),
      d.reviews.length
        ? d.reviews.map((r) =>
            h(
              "div",
              { class: "review" },
              h("strong", {}, r.title),
              " ",
              stars({ average: r.rating, count: 1 }),
              h("p", { class: "muted" }, `${r.name}${r.verified ? " · verified buyer" : ""}`),
              h("p", {}, r.body),
            ),
          )
        : h("p", { class: "muted" }, "No reviews yet."),
      reviewForm(handle),
    ),
  );
  refresh();
}

function reviewForm(handle) {
  if (!session) return h("p", { class: "muted" }, "Sign in to review a product you bought.");
  const rating = h(
    "select",
    { id: "rv-rating" },
    [5, 4, 3, 2, 1].map((n) => h("option", { value: n }, `${n} stars`)),
  );
  const title = h("input", { id: "rv-title", required: true, maxlength: 100 });
  const body = h("textarea", { id: "rv-body", rows: 3 });
  const err = h("p", { class: "error", role: "alert" });
  return h(
    "form",
    {
      class: "panel",
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = "";
        try {
          await api("/api/reviews", {
            method: "POST",
            body: { handle, rating: Number(rating.value), title: title.value, body: body.value },
          });
          toast("Thanks for your review");
          route();
        } catch (x) {
          err.textContent = x.message;
        }
      },
    },
    h("h3", {}, "Write a review"),
    h("div", { class: "field" }, h("label", { for: "rv-rating" }, "Rating"), rating),
    h("div", { class: "field" }, h("label", { for: "rv-title" }, "Title"), title),
    h("div", { class: "field" }, h("label", { for: "rv-body" }, "Your review"), body),
    err,
    h("button", { class: "btn", type: "submit" }, "Post review"),
  );
}

async function wishlist() {
  if (!session) return needSignIn();
  const [{ handles }, { products }] = await Promise.all([
    api("/api/wishlist"),
    api("/api/products"),
  ]);
  const mine = products.filter((p) => handles.includes(p.handle));
  main.replaceChildren(
    h("h1", {}, "Your wishlist"),
    mine.length
      ? h("div", { class: "grid" }, mine.map(card))
      : h("p", { class: "empty" }, "Nothing saved yet."),
  );
}

async function cart() {
  if (!session) return needSignIn();
  const c = await api("/api/cart");
  if (!c.lines.length)
    return void main.replaceChildren(
      h("h1", {}, "Your cart"),
      h("p", { class: "empty" }, "Your cart is empty."),
      h("a", { class: "btn", href: "#/shop" }, "Keep shopping"),
    );
  const save = async (lines) => {
    await api("/api/cart", { method: "PUT", body: { lines } });
    route();
  };
  const lines = c.lines.map(({ sku, qty }) => ({ sku, qty }));
  main.replaceChildren(
    h("h1", {}, "Your cart"),
    h(
      "table",
      {},
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", {}, "Item"),
          h("th", { class: "num" }, "Price"),
          h("th", { class: "num" }, "Qty"),
          h("th", { class: "num" }, "Total"),
          h("th", {}),
        ),
      ),
      h(
        "tbody",
        {},
        c.lines.map((l) =>
          h(
            "tr",
            {},
            h("td", {}, l.title),
            h("td", { class: "num" }, money(l.unit)),
            h(
              "td",
              { class: "num" },
              h("input", {
                type: "number",
                min: 1,
                max: 20,
                value: l.qty,
                style: "width:4.5rem",
                "aria-label": `Quantity of ${l.title}`,
                onchange: (e) =>
                  save(
                    lines.map((x) => (x.sku === l.sku ? { ...x, qty: Number(e.target.value) } : x)),
                  ),
              }),
            ),
            h("td", { class: "num" }, money(l.total)),
            h(
              "td",
              {},
              h(
                "button",
                { class: "chip", onclick: () => save(lines.filter((x) => x.sku !== l.sku)) },
                "Remove",
              ),
            ),
          ),
        ),
      ),
    ),
    totals(c),
    h("a", { class: "btn", href: "#/checkout" }, "Check out"),
  );
}

function totals(c) {
  return h(
    "div",
    { class: "totals" },
    h("p", {}, `Items ${money(c.subtotal)}`),
    h(
      "p",
      {},
      c.freeShipping
        ? "Shipping free (Makers' Circle)"
        : [`Shipping ${money(c.shipping)} `, h("a", { href: "#/membership" }, "Members ship free")],
    ),
    h("p", { class: "price" }, `Total ${money(c.total)}`),
  );
}

async function checkout() {
  if (!session) return needSignIn();
  const c = await api("/api/cart");
  if (!c.lines.length) return void (location.hash = "#/cart");
  const f = (id, label, v = "") => [
    h("label", { for: id }, label),
    h("input", { id, required: true, value: v, maxlength: 200 }),
  ];
  const err = h("p", { class: "error", role: "alert" });
  const submit = h("button", { class: "btn", type: "submit" }, `Pay ${money(c.total)} (test mode)`);
  main.replaceChildren(
    h("h1", {}, "Checkout"),
    totals(c),
    h(
      "form",
      {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = "";
          submit.disabled = true;
          const g = (id) => document.getElementById(id).value;
          try {
            const { order } = await api("/api/checkout", {
              method: "POST",
              body: {
                shipTo: {
                  name: g("c-name"),
                  address: g("c-addr"),
                  city: g("c-city"),
                  postcode: g("c-zip"),
                },
              },
            });
            toast(`Order ${order.number} placed`);
            location.hash = "#/orders";
          } catch (x) {
            err.textContent = x.message;
            submit.disabled = false;
          }
        },
      },
      h("div", { class: "field" }, f("c-name", "Full name", session.name)),
      h("div", { class: "field" }, f("c-addr", "Address")),
      h("div", { class: "field" }, f("c-city", "City")),
      h("div", { class: "field" }, f("c-zip", "Postcode")),
      h("p", { class: "muted" }, "Test mode: the payment is simulated and no card is needed."),
      err,
      submit,
    ),
  );
}

async function inbox() {
  if (!session) return needSignIn();
  const { items, unread } = await api("/api/inbox");
  main.replaceChildren(
    h("h1", {}, `Inbox (${unread} unread)`),
    items.length
      ? h(
          "ul",
          { class: "list" },
          items.map((i) => h("li", {}, h("strong", {}, i.title), h("p", {}, i.body))),
        )
      : h("p", { class: "empty" }, "Nothing here yet."),
    h(
      "button",
      {
        class: "chip",
        onclick: async () => {
          await api("/api/inbox", { method: "POST" });
          await inbox();
        },
      },
      "Mark all read",
    ),
  );
}

async function orders() {
  if (!session) return needSignIn();
  const { orders: list } = await api("/api/orders");
  const act = (o, to, text) =>
    h(
      "button",
      {
        class: "chip",
        onclick: async () => {
          await api(`/api/orders/${o.number}/advance`, { method: "POST", body: { to } });
          toast(`Order ${o.number} ${to}`);
          route();
        },
      },
      text,
    );
  main.replaceChildren(
    h("h1", {}, "Your orders"),
    list.length
      ? list.map((o) =>
          h(
            "div",
            { class: "panel" },
            h(
              "div",
              { class: "row" },
              h("strong", {}, o.number),
              h("span", { class: `status ${o.status}` }, o.status),
              h("span", { class: "price" }, money(o.total)),
              o.status === "paid" ? act(o, "shipped", "Simulate: maker ships") : null,
              o.status === "shipped" ? act(o, "delivered", "Simulate: delivered") : null,
            ),
            h(
              "ul",
              {},
              o.lines.map((l) => h("li", {}, `${l.qty} × ${l.title}`)),
              h("li", {}, o.shipping ? `Shipping ${money(o.shipping)}` : "Shipping free"),
            ),
            o.status === "delivered"
              ? h("p", { class: "muted" }, "Delivered: leave a review on the product page.")
              : null,
          ),
        )
      : h("p", { class: "empty" }, "No orders yet."),
  );
}

async function signin() {
  const email = h("input", {
    id: "si-email",
    type: "email",
    required: true,
    autocomplete: "email",
  });
  const name = h("input", { id: "si-name", required: true, autocomplete: "name" });
  const err = h("p", { class: "error", role: "alert" });
  main.replaceChildren(
    h("h1", {}, "Sign in"),
    h(
      "p",
      { class: "muted" },
      "This is a public demo: use a made-up email and name, never real details.",
    ),
    h(
      "form",
      {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            session = await api("/api/session", {
              method: "POST",
              body: { email: email.value, name: name.value },
            });
            await loadSession();
            location.hash = "#/";
          } catch (x) {
            err.textContent = x.message;
          }
        },
      },
      h(
        "p",
        { class: "muted" },
        "Demo sign-in: enter any email and name. There is no password in this demo.",
      ),
      h("div", { class: "field" }, h("label", { for: "si-email" }, "Email"), email),
      h("div", { class: "field" }, h("label", { for: "si-name" }, "Name"), name),
      err,
      h("button", { class: "btn", type: "submit" }, "Continue"),
    ),
  );
}

async function contact() {
  const f = (id, label, el) => h("div", { class: "field" }, h("label", { for: id }, label), el);
  const name = h("input", { id: "ct-name", required: true });
  const email = h("input", { id: "ct-email", type: "email", required: true });
  const msg = h("textarea", { id: "ct-msg", rows: 5, required: true });
  const err = h("p", { class: "error", role: "alert" });
  main.replaceChildren(
    h("h1", {}, "Contact us"),
    h(
      "form",
      {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = "";
          try {
            await api("/api/contact", {
              method: "POST",
              body: { name: name.value, email: email.value, message: msg.value },
            });
            main.replaceChildren(
              h("h1", {}, "Thank you"),
              h("p", {}, "We got your message and will reply soon."),
            );
          } catch (x) {
            err.textContent = x.message;
          }
        },
      },
      f("ct-name", "Name", name),
      f("ct-email", "Email", email),
      f("ct-msg", "Message", msg),
      err,
      h("button", { class: "btn", type: "submit" }, "Send"),
    ),
  );
}

async function cms(slug) {
  const { pages } = await api("/api/pages");
  const page = pages.find((x) => x.slug === `/${slug}`);
  if (!page) return void main.replaceChildren(h("p", { class: "empty" }, "Page not found."));
  document.title = `${page.title} · Loomhaven`;
  main.replaceChildren(
    h(
      "article",
      { class: "prose" },
      h("h1", {}, page.title),
      page.body.split("\n\n").map((t) => h("p", {}, t)),
    ),
  );
}

const membership = createMembership({
  h,
  api,
  toast,
  main,
  money,
  session: () => session,
  needSignIn,
  route: () => route(),
});

async function route() {
  const [path, query = ""] = location.hash.slice(1).split("?");
  const parts = (path || "/").split("/").filter(Boolean);
  document.title = "Loomhaven: handmade goods from independent makers";
  for (const a of document.querySelectorAll(".top nav a"))
    a.toggleAttribute("aria-current", a.getAttribute("href") === `#${path}`);
  try {
    const [head, arg] = parts;
    if (!head) await home();
    else if (head === "shop") await shop(query);
    else if (head === "product" && arg) await productPage(arg);
    else if (head === "page" && arg) await cms(arg);
    else if (head === "wishlist") await wishlist();
    else if (head === "cart") await cart();
    else if (head === "checkout") await checkout();
    else if (head === "membership") await membership.plansPage();
    else if (head === "account") await membership.accountPage(query);
    else if (head === "orders") await orders();
    else if (head === "inbox") await inbox();
    else if (head === "signin") await signin();
    else if (head === "contact") await contact();
    else main.replaceChildren(h("p", { class: "empty" }, "Page not found."));
  } catch (err) {
    main.replaceChildren(h("p", { class: "error", role: "alert" }, err.message));
  }
  main.focus({ preventScroll: true });
}

addEventListener("hashchange", () => {
  route();
  scrollTo(0, 0);
});
loadSession()
  .then(route)
  .catch((err) => main.replaceChildren(h("p", { class: "error" }, err.message)));
