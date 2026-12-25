import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { parseEnv } from "./env.js";
import { send } from "./http.js";
import { requestsFor } from "./requests.js";

const planSchema = z.object({
  hash: z.string(),
  identical: z.boolean(),
  blocked: z.boolean(),
  changes: z.array(z.object({ kind: z.string(), key: z.string(), op: z.string() })),
});
const applySchema = z.object({
  applied: z.array(z.object({ kind: z.string(), key: z.string(), op: z.string() })),
  failed: z.object({ code: z.string(), message: z.string() }).nullish(),
});

/** The same as `pluggie config apply -f pluggie.yaml`, for a machine that has no CLI yet: plan, then apply that plan. */
export async function applyConfig(
  env: Readonly<Record<string, string | undefined>>,
  file = new URL("../pluggie.yaml", import.meta.url),
): Promise<void> {
  const r = requestsFor(parseEnv(env), null);
  const yaml = readFileSync(file, "utf8");
  // Content (collections) and Dispatch (the pool) need their features on before the file applies.
  for (const feature of ["content", "geo", "dispatch"])
    await send(`features.on ${feature}`, r.featureOn(feature), z.unknown());
  const plan = await send("config.plan", r.planConfig(yaml), planSchema);
  if (plan.blocked)
    throw new Error("the plan is blocked; run `pluggie config plan -f pluggie.yaml` to see why");
  if (plan.identical) {
    process.stdout.write("pluggie.yaml is already applied\n");
    return;
  }
  for (const c of plan.changes) process.stdout.write(`  ${c.op} ${c.kind} ${c.key}\n`);
  const done = await send("config.apply", r.applyConfig(yaml, plan.hash), applySchema);
  if (done.failed) throw new Error(`apply stopped: ${done.failed.code}: ${done.failed.message}`);
  process.stdout.write(`applied ${done.applied.length} changes\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  applyConfig(process.env).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
