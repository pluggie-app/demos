import { pathToFileURL } from "node:url";
import { z } from "zod";
import { parseEnv } from "./env.js";
import { ApiError, send } from "./http.js";
import { BOOKMARKS, requestsFor } from "./requests.js";

const registeredSchema = z.object({ id: z.string(), tools: z.array(z.string()) });
const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const bookmarkSchema = z.object({ id: z.string(), url: z.string(), title: z.string() });
const listSchema = z.object({ bookmarks: z.array(bookmarkSchema) });

const out = (line: string): void => void process.stdout.write(`${line}\n`);

export async function seed(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const cfg = parseEnv(env);
  const manage = requestsFor(cfg, null);

  out("1. register the service (the gateway fetches its contract)");
  try {
    const reg = await send("services.external.register", manage.register(), registeredSchema);
    out(`  registered ${reg.id}; tools: ${reg.tools.join(", ")}`);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 409)) throw err;
    out("  already registered, skipped");
  }

  const minted = await send("environmentTokens.create", manage.mintToken(), mintedSchema);
  const r = requestsFor(cfg, minted.token);
  try {
    out("2. save bookmarks through the gateway");
    for (const b of BOOKMARKS) {
      const saved = await send("bookmarks.create", r.create(b), bookmarkSchema);
      out(`  ${saved.id}  ${saved.title}`);
    }
    out("3. read them back");
    const all = await send("bookmarks.list", r.list(), listSchema);
    for (const b of all.bookmarks) out(`  ${b.title} - ${b.url}`);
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
