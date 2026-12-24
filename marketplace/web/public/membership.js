// The Makers' Circle pages. app.js hands in its helpers so there is one `h`, one `api` and one toast.
const CARDS = [
  ["fake:ok", "Approved (fake:ok)"],
  ["fake:decline", "Declined (fake:decline)"],
  ["fake:3ds", "Bank asks to confirm (fake:3ds)"],
];
const PERK_LABELS = {
  "free-shipping": "Free shipping on every order",
  "early-access": "Early access to new makers",
};
const date = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

export function createMembership({ h, api, toast, main, money, session, needSignIn, route }) {
  const every = (p) => `${money(p.cents)} / ${p.interval}`;
  const perks = (list) =>
    h(
      "ul",
      { class: "perks" },
      list.map((k) => h("li", {}, PERK_LABELS[k] ?? k)),
    );

  function status(sub) {
    if (sub.cancelAtPeriodEnd) return `Ends ${date(sub.currentPeriodEnd)}`;
    if (sub.status === "trialing") return `Free trial until ${date(sub.trialEnd)}`;
    if (sub.status === "past_due") return "Payment overdue";
    return `Renews ${date(sub.currentPeriodEnd)}`;
  }

  /** The step a 3-D Secure card needs: an inline "bank" panel instead of a browser dialog. */
  function bankPanel(checkout, done, cancel) {
    const err = h("p", { class: "error", role: "alert" });
    const approve = h(
      "button",
      {
        class: "btn",
        onclick: async () => {
          approve.disabled = true;
          err.textContent = "";
          try {
            await api("/api/membership/approve", {
              method: "POST",
              body: { subscriptionId: checkout.subscription.id, paymentId: checkout.paymentId },
            });
            done();
          } catch (x) {
            err.textContent = x.message;
            approve.disabled = false;
          }
        },
      },
      "Approve payment",
    );
    return h(
      "div",
      { class: "panel bank", role: "group", "aria-label": "Bank confirmation" },
      h("strong", {}, "Your bank asks you to confirm this payment"),
      h(
        "p",
        { class: "muted" },
        "Test mode: nothing is charged. This stands in for the 3-D Secure step.",
      ),
      err,
      h(
        "div",
        { class: "row" },
        approve,
        h("button", { class: "chip", onclick: cancel }, "Cancel"),
      ),
    );
  }

  function planCard(p, current, cardSel, onJoin) {
    const err = h("p", { class: "error", role: "alert" });
    const slot = h("div", {});
    const join = h(
      "button",
      {
        class: "btn",
        onclick: async () => {
          err.textContent = "";
          join.disabled = true;
          join.textContent = "Joining...";
          try {
            const out = await api("/api/membership/subscribe", {
              method: "POST",
              body: { price: p.key, card: cardSel.value },
            });
            if (out.status === "complete") return onJoin();
            slot.replaceChildren(
              bankPanel(out, onJoin, () => {
                slot.replaceChildren();
                join.disabled = false;
                join.textContent = "Join";
                toast("Checkout left unfinished");
              }),
            );
          } catch (x) {
            err.textContent = x.message;
            join.disabled = false;
            join.textContent = "Join";
          }
        },
      },
      "Join",
    );
    return h(
      "article",
      { class: "panel plan" },
      h("h2", {}, p.name),
      h("p", { class: "price" }, every(p)),
      p.trialDays ? h("span", { class: "badge" }, `${p.trialDays}-day free trial`) : null,
      perks(p.perks),
      current
        ? h("a", { class: "chip", href: "#/account" }, "You are a member: manage")
        : [err, join, slot],
    );
  }

  async function plansPage() {
    const [{ plans }, mine] = await Promise.all([
      api("/api/membership/plans"),
      session() ? api("/api/membership") : { subscription: null },
    ]);
    const cardSel = h(
      "select",
      { id: "m-card", "aria-describedby": "m-card-hint" },
      CARDS.map(([v, label]) => h("option", { value: v }, label)),
    );
    const go = () => {
      toast("Welcome to the Circle");
      location.hash = "#/account";
    };
    main.replaceChildren(
      h("h1", {}, "Loomhaven Makers' Circle"),
      h(
        "p",
        { class: "muted" },
        "Free shipping and early access to new makers, for one small fee.",
      ),
      session()
        ? h(
            "div",
            { class: "field" },
            h("label", { for: "m-card" }, "Test card"),
            cardSel,
            h(
              "p",
              { id: "m-card-hint", class: "muted" },
              "A free trial charges nothing, so a decline or a bank step shows on the yearly plan.",
            ),
          )
        : h("p", {}, h("a", { href: "#/signin" }, "Sign in"), " to join."),
      h(
        "div",
        { class: "plans" },
        plans.map((p) => planCard(p, Boolean(mine.subscription), cardSel, go)),
      ),
    );
    if (!session()) for (const b of main.querySelectorAll(".plan .btn")) b.disabled = true;
  }

  function changeBlock(sub, other) {
    const out = h("div", { "aria-live": "polite" });
    const err = h("p", { class: "error", role: "alert" });
    const look = h(
      "button",
      {
        class: "chip",
        onclick: async () => {
          err.textContent = "";
          look.disabled = true;
          try {
            const pv = await api("/api/membership/preview", {
              method: "POST",
              body: { subscriptionId: sub.id, price: other.price },
            });
            const confirm = h(
              "button",
              {
                class: "btn",
                onclick: async () => {
                  confirm.disabled = true;
                  try {
                    await api("/api/membership/change", {
                      method: "POST",
                      body: { subscriptionId: sub.id, price: other.price },
                    });
                    toast(`Moved to ${other.name}`);
                    route();
                  } catch (x) {
                    err.textContent = x.message;
                    confirm.disabled = false;
                  }
                },
              },
              "Confirm switch",
            );
            out.replaceChildren(
              h(
                "p",
                {},
                `Due now ${money(pv.amountDue)}`,
                pv.credit ? `, credit ${money(pv.credit)}` : "",
                pv.nextInvoice
                  ? `. Next invoice ${money(pv.nextInvoice.total)} on ${date(pv.nextInvoice.periodStart)}.`
                  : ".",
              ),
              confirm,
            );
          } catch (x) {
            err.textContent = x.message;
          }
          look.disabled = false;
        },
      },
      `Preview switch to ${other.name}`,
    );
    return h("div", {}, look, err, out);
  }

  async function accountPage(query) {
    if (!session()) return needSignIn();
    const [{ plans }, mine] = await Promise.all([
      api("/api/membership/plans"),
      api("/api/membership"),
    ]);
    const sub = mine.subscription;
    const notice = new URLSearchParams(query).get("notice")
      ? h("p", { class: "error", role: "alert" }, "The billing portal is not switched on yet.")
      : null;
    const head = h("h1", {}, "Your account");
    const who = h("p", { class: "muted" }, `${session().name}, ${session().email}`);
    if (!sub) {
      return void main.replaceChildren(
        head,
        who,
        notice,
        h(
          "div",
          { class: "panel" },
          h("h2", {}, "Makers' Circle"),
          h("p", {}, "You are not a member yet."),
          h("a", { class: "btn", href: "#/membership" }, "See the plans"),
        ),
      );
    }
    const plan = plans.find((p) => p.key === sub.plan);
    const other = plans.find((p) => p.key !== sub.plan);
    const state = h("span", { class: "badge" }, status(sub));
    const toggle = h(
      "button",
      { class: "chip" },
      sub.cancelAtPeriodEnd ? "Resume" : "Cancel membership",
    );
    const err = h("p", { class: "error", role: "alert" });
    toggle.onclick = async () => {
      const cancel = !sub.cancelAtPeriodEnd;
      const before = { ...sub };
      // Optimistic: show the result now, put it back if the backend refuses.
      sub.cancelAtPeriodEnd = cancel;
      state.textContent = status(sub);
      toggle.textContent = cancel ? "Resume" : "Cancel membership";
      err.textContent = "";
      try {
        await api(`/api/membership/${cancel ? "cancel" : "resume"}`, {
          method: "POST",
          body: { subscriptionId: sub.id },
        });
        toast(cancel ? "Membership ends at the period end" : "Membership resumed");
      } catch (x) {
        Object.assign(sub, before);
        state.textContent = status(sub);
        toggle.textContent = sub.cancelAtPeriodEnd ? "Resume" : "Cancel membership";
        err.textContent = x.message;
      }
    };
    main.replaceChildren(
      head,
      who,
      notice,
      h(
        "div",
        { class: "panel" },
        h("h2", {}, "Makers' Circle"),
        h("div", { class: "row" }, h("strong", {}, plan?.name ?? sub.plan), state),
        perks(mine.entitlements),
        h(
          "div",
          { class: "row" },
          h("a", { class: "btn", href: "/api/membership/portal" }, "Manage membership"),
          toggle,
        ),
        err,
        other ? changeBlock(sub, other) : null,
      ),
    );
  }

  return { plansPage, accountPage };
}
