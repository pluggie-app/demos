import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { z } from "zod";
import { parseSeedEnv } from "./env.js";
import { send, type ApiRequest } from "./http.js";
import { MEMBERS, manageRequests, realtimeRequests } from "./requests.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const planSchema = z.looseObject({ hash: z.string() });
const appliedSchema = z.looseObject({
  failed: z.looseObject({ code: z.string(), message: z.string() }).nullish(),
});

export type Sender = <S extends z.ZodType>(
  step: string,
  req: ApiRequest,
  schema: S,
) => Promise<z.infer<S>>;

/** The room, its members and the namespace rules; the token it mints lives for this run only. */
export async function seed(
  env: Readonly<Record<string, string | undefined>>,
  document: unknown,
  sendFn: Sender,
  out: (line: string) => void = () => undefined,
): Promise<void> {
  const cfg = parseSeedEnv(env);
  const manage = manageRequests(cfg, cfg.token);

  out("1. turn Realtime on");
  await sendFn("features.on realtime", manage.featureOn(), z.unknown());

  out("2. apply pluggie.yaml (the announce namespace)");
  const plan = await sendFn("config plan", manage.configPlan(document), planSchema);
  const applied = await sendFn(
    "config apply",
    manage.configApply(document, plan.hash),
    appliedSchema,
  );
  if (applied.failed) {
    throw new Error(`config apply stopped (${applied.failed.code}): ${applied.failed.message}`);
  }

  const minted = await sendFn("environmentTokens.create", manage.mintToken(), mintedSchema);
  const rt = realtimeRequests(cfg, minted.token);
  try {
    out("3. create the guild room and add its members");
    try {
      await sendFn("rooms.create", rt.createRoom(), z.unknown());
    } catch (err) {
      // 409: the room exists from an earlier run.
      if (!(err instanceof Error && /\(409\)/.test(err.message))) throw err;
      out("  the room exists");
    }
    await sendFn("rooms.members.add", rt.addMembers(MEMBERS), z.unknown());
  } finally {
    await sendFn("environmentTokens.revoke", manage.revokeToken(minted.info.id), z.unknown());
    out("seed token revoked");
  }
  out("done: create an API key for the server (see README), then npm start");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const document: unknown = parse(
    readFileSync(new URL("../pluggie.yaml", import.meta.url), "utf8"),
  );
  seed(
    process.env,
    document,
    (step, req, schema) => send(step, req, schema),
    (line) => process.stdout.write(`${line}\n`),
  ).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
