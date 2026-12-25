import { pathToFileURL } from "node:url";
import { z } from "zod";
import { parseEnv } from "./env";
import { ApiError, isServiceDown, send, type ApiRequest } from "./http";
import { DRIVERS, JOBS, ONLINE_AT_START, requestsFor } from "./requests";
import { TEMPLATES } from "./ride/templates";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const mcpSchema = z.object({
  result: z.object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ text: z.string() })).min(1),
  }),
});
const countSchema = z.object({ count: z.number() });

const out = (line: string): void => void process.stdout.write(`${line}\n`);

/** A re-run hits what exists already: a conflict means "done before", anything else is a failure. */
async function once<T>(step: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      out(`  ${step}: exists, skipped`);
      return null;
    }
    throw err;
  }
}

/** An MCP tool call answers 200 with the tool's text; a tool error is in `isError`. */
async function tool<S extends z.ZodType>(
  step: string,
  req: ApiRequest,
  schema: S,
): Promise<z.infer<S>> {
  const answer = await send(step, req, mcpSchema);
  const text = answer.result.content[0]?.text ?? "";
  if (answer.result.isError) throw new Error(`${step}: ${text.slice(0, 300)}`);
  return schema.parse(JSON.parse(text));
}

export async function seed(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const cfg = parseEnv(env);
  const manage = requestsFor(cfg, null);

  // The gateway takes an environment token, not the personal one; it lives in memory for this run only.
  const minted = await send("environmentTokens.create", manage.mintToken(), mintedSchema);
  const r = requestsFor(cfg, minted.token);
  try {
    out("1. payments (test mode: the fake processor, no card, no Stripe key)");
    await send("payments.merchant.onboard", r.onboardMerchant(), z.unknown());

    out("2. ledger accounts");
    for (const a of r.ledgerAccounts()) {
      await once(`ledger ${a.key}`, () =>
        send("ledger.accounts.create", r.createLedgerAccount(a.key, a.allowNegative), z.unknown()),
      );
    }

    out("3. notification templates");
    for (const t of TEMPLATES) {
      await once(`template ${t.key}`, () =>
        send("notify.templates.create", r.createTemplate(t), z.unknown()),
      );
    }

    out("4. zone and drivers");
    if ((await tool("zones.count", r.countZones(), countSchema)).count === 0) {
      await tool("zones.create", r.createZone(), z.unknown());
      out("  zone dubai");
    } else out("  zone: exists, skipped");
    if ((await tool("drivers.count", r.countDrivers(), countSchema)).count === 0) {
      for (const d of DRIVERS) {
        await tool("drivers.create", r.createDriver(d), z.unknown());
        out(`  driver ${d.handle}`);
      }
    } else out("  drivers: exist, skipped");

    out("5. dispatch agents (drivers on shift, placed on the map)");
    for (const d of DRIVERS) {
      await send("dispatch.agents.put", r.putAgent(d), z.unknown());
      if (!ONLINE_AT_START.has(d.handle)) {
        out(`  ${d.handle}: offline`);
        continue;
      }
      try {
        await send("dispatch.agents.locate", r.locateAgent(d), z.unknown());
        out(`  ${d.handle}: online`);
      } catch (err) {
        if (!isServiceDown(err)) throw err;
        out(`  ${d.handle}: online, not placed (Geo is down; re-run the seed)`);
      }
    }

    out("6. scheduled jobs");
    if (cfg.workerUrl) {
      for (const job of JOBS) {
        await once(job.name, () => send("jobs.create", r.createJob(job), z.unknown()));
        out(`  ${job.name} (${job.cron})`);
      }
    } else
      out("  WORKER_URL not set: deploy the Worker, then re-run `npm run seed` to add the jobs");
  } finally {
    await send("environmentTokens.revoke", manage.revokeToken(minted.info.id), z.unknown());
    out("seed token revoked");
  }
  out("done");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed(process.env).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
