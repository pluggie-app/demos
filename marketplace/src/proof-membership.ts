import { z } from "zod";
import { createShopperAuth } from "./auth.ts";
import { parseEnv } from "./env.ts";
import { createManage } from "./manage.ts";
import {
  approveAction,
  changePlan,
  getMembership,
  hasPerk,
  listPlans,
  portalUrl,
  previewChange,
  setCancelAtPeriodEnd,
  shippingFor,
  subscribe,
  type Deps,
} from "./membership.ts";
import { createMcp } from "./mcp.ts";
import { PERK_EARLY_ACCESS, PERK_FREE_SHIPPING, SHIPPING_CENTS } from "./model.ts";
import { createRest } from "./rest.ts";
import { ShopError } from "./shop.ts";

function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(`membership proof: expected ${what}`);
}

/**
 * Three fresh shoppers walk the Makers' Circle through the same operations the Worker uses. A trial
 * is given once per shopper and plan, so every run needs new emails: pass a new `runId`.
 */
export async function proofMembership(
  deps: Deps,
  runId: string,
  returnUrl: string,
): Promise<string[]> {
  const log: string[] = [];
  const step = (line: string) => {
    log.push(line);
    console.log(`  ${line}`);
  };
  const plans = await listPlans(deps.mcp);
  const monthly = plans.find((p) => p.key === "circle-monthly");
  const yearly = plans.find((p) => p.key === "circle-yearly");
  expect(Boolean(monthly && yearly), "both Circle plans in the catalog");
  step(
    `catalog: ${plans.map((p) => `${p.key} ${p.cents}c/${p.interval} trial ${p.trialDays}d`).join(", ")}`,
  );

  // Shopper A: the monthly plan, with its trial.
  const a = await deps.auth.ensure(`proof-${runId}-a@example.test`, "Proof A");
  expect(!(await hasPerk(deps.mcp, a, PERK_FREE_SHIPPING)), "no perk before joining");
  expect(
    (await shippingFor(deps, `proof-${runId}-a@example.test`)) === SHIPPING_CENTS,
    "full shipping before joining",
  );
  const joined = await subscribe(deps, a, { price: "circle-monthly", card: "fake:ok" });
  expect(joined.status === "complete", "a trial checkout to complete");
  expect(joined.subscription.status === "trialing", "the monthly plan to start trialing");
  step(`A joined monthly: ${joined.subscription.status} until ${joined.subscription.trialEnd}`);
  const member = await getMembership(deps, a);
  expect(
    [PERK_FREE_SHIPPING, PERK_EARLY_ACCESS].every((k) => member.entitlements.includes(k)),
    "both perks while trialing",
  );
  expect(await hasPerk(deps.mcp, a, PERK_FREE_SHIPPING), "can(free-shipping) to allow");
  expect(
    (await shippingFor(deps, `proof-${runId}-a@example.test`)) === 0,
    "free shipping for a member",
  );
  step(`A perks: ${member.entitlements.join(", ")}; shipping 0 instead of ${SHIPPING_CENTS}`);

  const preview = await previewChange(deps, a, {
    subscriptionId: joined.subscription.id,
    price: "circle-yearly",
  });
  step(
    `A preview monthly to yearly: due now ${preview.amountDue}, credit ${preview.credit}, next invoice ${preview.nextInvoice?.total ?? "none"} (a trial is not prorated)`,
  );

  const cancelled = await setCancelAtPeriodEnd(deps, a, joined.subscription.id, true);
  expect(cancelled.cancelAtPeriodEnd, "cancel at period end to stick");
  expect(await hasPerk(deps.mcp, a, PERK_FREE_SHIPPING), "perks to last until the period ends");
  step(`A cancelled at period end (${cancelled.currentPeriodEnd}); perks still on`);
  const resumed = await setCancelAtPeriodEnd(deps, a, joined.subscription.id, false);
  expect(!resumed.cancelAtPeriodEnd, "resume to clear the cancel");
  step("A resumed");

  try {
    await portalUrl(deps, a, returnUrl);
    step("A portal link: made (not printed, it carries a login)");
  } catch (err) {
    if (!(err instanceof ShopError) || err.code !== "unavailable") throw err;
    step("A portal link: off until the platform sets SUBSCRIPTIONS_PORTAL_SECRET");
  }

  // Shopper B: the yearly plan, with a card that needs the bank.
  const b = await deps.auth.ensure(`proof-${runId}-b@example.test`, "Proof B");
  const waiting = await subscribe(deps, b, { price: "circle-yearly", card: "fake:3ds" });
  expect(waiting.status === "requires_action", "3-D Secure to ask for action");
  expect(!(await hasPerk(deps.mcp, b, PERK_FREE_SHIPPING)), "no perk before the bank approves");
  step(`B yearly with fake:3ds: ${waiting.status}, no perk yet`);
  if (waiting.status === "complete") throw new Error("unreachable");
  const done = await approveAction(deps, b, {
    subscriptionId: waiting.subscription.id,
    paymentId: waiting.paymentId,
  });
  expect(
    done.status === "complete" && done.subscription.status === "active",
    "an active subscription after approval",
  );
  expect(await hasPerk(deps.mcp, b, PERK_FREE_SHIPPING), "perk after approval");
  step(`B approved: ${done.subscription.status}, perk on`);
  const down = await previewChange(deps, b, {
    subscriptionId: done.subscription.id,
    price: "circle-monthly",
  });
  step(`B preview yearly to monthly: due now ${down.amountDue}, credit ${down.credit}`);
  const moved = await changePlan(deps, b, {
    subscriptionId: done.subscription.id,
    price: "circle-monthly",
  });
  step(`B moved to ${moved.subscription.price}: credit ${moved.proration?.credit ?? 0}`);

  // Shopper C: a declined card keeps nothing.
  const c = await deps.auth.ensure(`proof-${runId}-c@example.test`, "Proof C");
  let declined = false;
  try {
    await subscribe(deps, c, { price: "circle-yearly", card: "fake:decline" });
  } catch (err) {
    declined = err instanceof ShopError && err.code === "payment_failed";
    if (!declined) throw err;
  }
  expect(declined, "a declined card to refuse the checkout");
  expect((await getMembership(deps, c)).subscription === null, "no subscription after a decline");
  step("C yearly with fake:decline: refused, nothing kept");
  return log;
}

const extra = z.object({ PLUGGIE_ENV_ID: z.string().min(1) });

async function main(): Promise<void> {
  const cfg = parseEnv(process.env);
  const { PLUGGIE_ENV_ID } = extra.parse(process.env);
  const manage = createManage(cfg);
  const minted = await manage.mintToken("marketplace-membership-proof");
  try {
    console.log("proof: Makers' Circle");
    const deps: Deps = {
      mcp: createMcp(cfg.baseUrl, minted.token),
      rest: createRest(cfg.baseUrl, minted.token, "subscriptions"),
      auth: createShopperAuth(`${cfg.baseUrl}/api/v1/_svc/auth/id/${PLUGGIE_ENV_ID}`, minted.token),
    };
    await proofMembership(
      deps,
      Date.now().toString(36),
      "https://loomhaven.partners-0a6.workers.dev/#/account",
    );
    console.log("membership proof passed");
  } finally {
    await manage.revokeToken(minted.info.id);
  }
}

if (process.argv[1]?.endsWith("proof-membership.ts")) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
