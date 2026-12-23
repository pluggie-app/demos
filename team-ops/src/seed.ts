import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { bundleFile } from "./bundle.js";
import { parseEnv, type Config } from "./env.js";
import { send, type ApiRequest } from "./http.js";
import { buildSeedPlan } from "./plan.js";
import { McpAnswer, MintedToken, mcpText, requestsFor } from "./requests.js";
import type { Sender } from "./apply.js";

const Unknown = z.unknown();

export async function seed(
  c: Config,
  root: string,
  sendFn: Sender,
  now: Date = new Date(),
): Promise<void> {
  const r = requestsFor(c.baseUrl, c.appId, c.environment);
  const plan = buildSeedPlan(now);
  const minted = await sendFn(
    "mint seed token",
    r.manage.mintToken(c.token, "team-ops-seed"),
    MintedToken,
  );
  const gateway = minted.token;
  try {
    mcpText(
      "deploy seed function",
      await sendFn(
        "deploy seed function",
        r.mcp(gateway, "deploy_function", {
          name: "team-ops-seed",
          code: bundleFile(root, "functions/seed.ts"),
          public: false,
        }),
        McpAnswer,
      ),
    );
    try {
      const added = await sendFn(
        "load data",
        r.invoke(gateway, "team-ops-seed", plan.data),
        Unknown,
      );
      console.log("data:", JSON.stringify(added));
    } finally {
      mcpText(
        "remove seed function",
        await sendFn(
          "remove seed function",
          r.mcp(gateway, "delete_function", { name: "team-ops-seed" }),
          McpAnswer,
        ),
      );
    }
    await sendFn(
      "workspace subscription",
      r.service.create(gateway, "subscriptions", "/subscriptions", plan.subscription),
      Unknown,
    );
    for (const shift of plan.shifts) {
      await sendFn(
        `shift ${shift.subject}`,
        r.service.create(gateway, "scheduling", "/bookings", shift),
        Unknown,
      );
    }
  } finally {
    await sendFn("revoke seed token", r.manage.revokeToken(c.token, minted.info.id), Unknown).catch(
      () => undefined,
    );
  }
}

export type { ApiRequest };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  await seed(parseEnv(process.env), root, (step, req, schema) => send(step, req, schema));
  console.log("seeded");
}
