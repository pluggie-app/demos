import { readFileSync } from "node:fs";
import { z } from "zod";
import { parseEnv, type Config } from "./env.ts";
import { ApiError, createManage, type Manage } from "./manage.ts";
import { createMcp, isConflict, type Mcp } from "./mcp.ts";
import {
  CHANNEL,
  CIRCLE_PERKS,
  CIRCLE_PLANS,
  CURRENCY,
  KINDS,
  LOCATION,
  PORTAL_ORIGINS,
  PRICE_LIST,
  PRODUCT_TYPE,
  TEMPLATES,
} from "./model.ts";

const FEATURES = [
  "media",
  "catalog",
  "payments",
  "notify",
  "jobs",
  "webhooks",
  "subscriptions",
  "pluggie-auth",
] as const;
const PLUGINS = ["cms", "contact_forms"] as const;
const anything = z.unknown();

/** Runs one idempotent step; "already there" is fine, anything else stops the setup. */
async function once(step: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
    console.log(`  ok   ${step}`);
  } catch (err) {
    if (isConflict(err) || (err instanceof ApiError && err.status === 409)) {
      console.log(`  skip ${step} (already there)`);
      return;
    }
    throw err;
  }
}

export interface Summary {
  planned: number;
  identicalAfter: boolean;
}

/** Applies pluggie.yaml, then the parts config-as-code does not cover yet (GAPS.md). */
export async function setup(
  manage: Manage,
  mcp: Mcp,
  yaml: string,
  workerUrl: string | undefined,
  jobSecret = "",
): Promise<Summary> {
  console.log("services and plugins");
  for (const f of FEATURES) await once(`feature ${f}`, () => manage.featureOn(f));
  for (const id of PLUGINS) {
    await once(`plugin ${id}`, () => mcp.call("enable_plugin", { id }, anything));
  }

  console.log("config as code (pluggie.yaml)");
  const plan = await manage.plan(yaml);
  console.log(`  plan: ${plan.changes.length} change(s), identical=${plan.identical}`);
  if (!plan.identical) {
    if (plan.requiresConfirmation) throw new Error("plan needs confirmation: it drops stored data");
    await manage.apply(yaml, plan.hash);
  }
  const again = await manage.plan(yaml);
  if (!again.identical)
    throw new Error("plan after apply still has changes: config does not converge");
  console.log("  plan after apply: identical");

  console.log("catalog");
  await once(`type ${PRODUCT_TYPE}`, () =>
    mcp.call(
      "catalog_types_create",
      {
        key: PRODUCT_TYPE,
        name: "Handmade goods",
        attributes: [
          attr("vendor", "Maker", "text", { facetable: true, searchable: true }),
          attr("kind", "Kind", "enum", { options: [...KINDS], facetable: true }),
          attr("material", "Material", "text", { facetable: true, searchable: true }),
          attr("image", "Image URL", "text", {}),
          attr("price_from", "Price from (cents)", "number", { sortable: true }),
        ],
      },
      anything,
    ),
  );
  await once(`location ${LOCATION}`, () =>
    mcp.call(
      "catalog_locations_create",
      {
        key: LOCATION,
        name: "Makers hub",
        kind: "warehouse",
        channels: [],
        priority: 100,
        active: true,
      },
      anything,
    ),
  );
  await once(`price list ${PRICE_LIST}`, () =>
    mcp.call(
      "catalog_price-lists_create",
      {
        key: PRICE_LIST,
        name: "Web, US dollars",
        channel: CHANNEL,
        currency: CURRENCY,
        priority: 100,
        taxInclusive: false,
      },
      anything,
    ),
  );

  console.log("payments (test mode)");
  await once("merchant", () =>
    mcp.call("payments_merchant_onboard", { country: "us", defaultCurrency: "usd" }, anything),
  );

  console.log("makers circle (subscriptions)");
  for (const p of CIRCLE_PLANS) {
    await once(`plan ${p.key}`, () =>
      mcp.call(
        "subscriptions_plans_create",
        { key: p.key, name: p.name, entitlements: [...CIRCLE_PERKS], trialDays: p.trialDays },
        anything,
      ),
    );
    await once(`price ${p.key}`, () =>
      mcp.call(
        "subscriptions_prices_create",
        { key: p.key, plan: p.key, currency: "usd_cents", amount: p.cents, interval: p.interval },
        anything,
      ),
    );
  }
  await once("portal return origins", () =>
    mcp.call("subscriptions_settings_update", { portalReturnOrigins: PORTAL_ORIGINS }, anything),
  );

  console.log("notify templates");
  for (const t of TEMPLATES) {
    await once(`template ${t.key}`, () =>
      mcp.call(
        "notify_templates_create",
        {
          key: t.key,
          category: "orders",
          transactional: true,
          variables: Object.fromEntries(
            ["number", "name", "total"].map((v) => [v, { type: "string", required: false }]),
          ),
          content: {
            email: { subject: t.subject, text: t.text },
            in_app: { title: t.title, body: t.body },
          },
        },
        anything,
      ),
    );
  }

  console.log("webhooks");
  for (const type of ["marketplace.order.paid", "marketplace.order.shipped"]) {
    await once(`event type ${type}`, () =>
      mcp.call(
        "webhooks_event-types_create",
        { name: type, description: `Loomhaven ${type}` },
        anything,
      ),
    );
  }

  if (workerUrl) {
    if (!jobSecret)
      throw new Error(
        "WORKER_URL needs JOB_SECRET, the key the Worker checks on /jobs/abandoned-carts",
      );
    console.log("jobs");
    await once("job abandoned-carts", () =>
      mcp.call(
        "jobs_create",
        {
          name: "abandoned-carts",
          description:
            "Hourly: remind shoppers about carts left for an hour and release expired holds.",
          triggers: [{ kind: "cron", cron: "0 * * * *", timezone: "UTC", input: {} }],
          action: {
            kind: "webhook",
            url: `${workerUrl}/jobs/abandoned-carts?key=${encodeURIComponent(jobSecret)}`,
            method: "POST",
          },
        },
        anything,
      ),
    );
  }
  return { planned: plan.changes.length, identicalAfter: again.identical };
}

function attr(
  key: string,
  label: string,
  kind: string,
  extra: { options?: string[]; facetable?: boolean; searchable?: boolean; sortable?: boolean },
) {
  return {
    key,
    label,
    kind,
    required: false,
    variantLevel: false,
    facetable: false,
    searchable: false,
    sortable: false,
    ...extra,
  };
}

async function main(): Promise<void> {
  const cfg: Config = parseEnv(process.env);
  const manage = createManage(cfg);
  const minted = await manage.mintToken("marketplace-setup");
  try {
    const mcp = createMcp(cfg.baseUrl, minted.token);
    const yaml = readFileSync(new URL("../pluggie.yaml", import.meta.url), "utf8");
    await setup(
      manage,
      mcp,
      yaml,
      process.env.WORKER_URL?.replace(/\/+$/, ""),
      process.env.JOB_SECRET,
    );
    console.log("done");
  } finally {
    await manage.revokeToken(minted.info.id);
  }
}

if (process.argv[1]?.endsWith("setup.ts")) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
