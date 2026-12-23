import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { bundleFile } from "./bundle.js";
import { coreDocument, parseConfig, type TeamOpsConfig } from "./config.js";
import { parseEnv, type Config } from "./env.js";
import { ApiError, send, type ApiRequest } from "./http.js";
import { McpAnswer, MintedToken, mcpText, requestsFor } from "./requests.js";

export type Sender = <S extends z.ZodType>(
  step: string,
  req: ApiRequest,
  schema: S,
) => Promise<z.infer<S>>;

export interface ApplyResult {
  features: string[];
  contentChanges: number;
  functions: string[];
  upserted: Record<string, string[]>;
}

const Unknown = z.unknown();
const PlanSummary = z.looseObject({ hash: z.string(), changes: z.array(z.unknown()).optional() });
const ApplyOutcome = z.looseObject({
  applied: z.array(z.unknown()),
  failed: z
    .looseObject({
      change: z.looseObject({ kind: z.string(), key: z.string() }),
      code: z.string(),
      message: z.string(),
    })
    .nullish(),
});

async function upsert(
  send: Sender,
  step: string,
  create: ApiRequest,
  update: ApiRequest,
): Promise<void> {
  try {
    await send(`${step} (create)`, create, Unknown);
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 409 && e.status !== 422)) throw e;
    await send(`${step} (update)`, update, Unknown);
  }
}

/**
 * Applies `pluggie.yaml`. The `content` section goes through the config engine (spec 62); the
 * sections no service has ported to it yet go through the operations the spec's coverage table names.
 */
export async function applyConfig(
  cfg: TeamOpsConfig,
  root: string,
  c: Config,
  sendFn: Sender,
): Promise<ApplyResult> {
  const r = requestsFor(c.baseUrl, c.appId, c.environment);
  const result: ApplyResult = { features: [], contentChanges: 0, functions: [], upserted: {} };

  for (const feature of Object.keys(cfg.services)) {
    await sendFn(`feature ${feature}`, r.manage.featureOn(c.token, feature), Unknown);
    result.features.push(feature);
  }

  const document = coreDocument(cfg);
  const plan = await sendFn("config plan", r.manage.configPlan(c.token, document), PlanSummary);
  const outcome = await sendFn(
    "config apply",
    r.manage.configApply(c.token, document, plan.hash),
    ApplyOutcome,
  );
  if (outcome.failed) {
    const f = outcome.failed;
    throw new Error(
      `config apply stopped at ${f.change.kind} ${f.change.key} (${f.code}): ${f.message}`,
    );
  }
  result.contentChanges = plan.changes?.length ?? 0;

  const minted = await sendFn(
    "mint apply token",
    r.manage.mintToken(c.token, "team-ops-apply"),
    MintedToken,
  );
  const gateway = minted.token;
  try {
    for (const [name, spec] of Object.entries(cfg.functions)) {
      const args = {
        name,
        code: bundleFile(root, spec.source),
        public: spec.public,
        ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}),
        ...(spec.memoryMb ? { memoryMb: spec.memoryMb } : {}),
      };
      mcpText(
        `function ${name}`,
        await sendFn(`function ${name}`, r.mcp(gateway, "deploy_function", args), McpAnswer),
      );
      result.functions.push(name);
    }
    const note = (kind: string, key: string) => (result.upserted[kind] ??= []).push(key);

    for (const [key, t] of Object.entries(cfg.notify.templates)) {
      await upsert(
        sendFn,
        `template ${key}`,
        r.service.create(gateway, "notify", "/templates", { key, ...(t as object) }),
        r.service.update(
          gateway,
          "notify",
          `/templates/${key}`,
          { spec: { key, ...(t as object) } },
          "PUT",
        ),
      );
      note("notify.templates", key);
    }
    for (const [key, res] of Object.entries(cfg.scheduling.resources)) {
      await upsert(
        sendFn,
        `resource ${key}`,
        r.service.create(gateway, "scheduling", "/resources", { key, ...(res as object) }),
        r.service.update(gateway, "scheduling", `/resources/${key}`, res),
      );
      note("scheduling.resources", key);
    }
    for (const [key, plan2] of Object.entries(cfg.subscriptions.plans)) {
      await upsert(
        sendFn,
        `plan ${key}`,
        r.service.create(gateway, "subscriptions", "/plans", { key, ...(plan2 as object) }),
        r.service.update(gateway, "subscriptions", `/plans/${key}`, plan2),
      );
      note("subscriptions.plans", key);
    }
    for (const [key, price] of Object.entries(cfg.subscriptions.prices)) {
      // A price is immutable but for its active flag, so an existing one is left as it is.
      await upsert(
        sendFn,
        `price ${key}`,
        r.service.create(gateway, "subscriptions", "/prices", { key, ...(price as object) }),
        r.service.update(gateway, "subscriptions", `/prices/${key}`, { active: true }),
      );
      note("subscriptions.prices", key);
    }
    for (const [name, job] of Object.entries(cfg.jobs)) {
      await upsert(
        sendFn,
        `job ${name}`,
        r.service.create(gateway, "jobs", "/", { name, ...job }),
        r.service.update(gateway, "jobs", `/${name}`, { spec: { name, ...job } }, "PUT"),
      );
      note("jobs", name);
    }
  } finally {
    await sendFn(
      "revoke apply token",
      r.manage.revokeToken(c.token, minted.info.id),
      Unknown,
    ).catch(() => undefined);
  }
  return result;
}

export function loadConfig(root: string): TeamOpsConfig {
  return parseConfig(readFileSync(resolve(root, "pluggie.yaml"), "utf8"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const c = parseEnv(process.env);
  const result = await applyConfig(loadConfig(root), root, c, (step, req, schema) =>
    send(step, req, schema),
  );
  console.log(JSON.stringify(result, null, 2));
}
