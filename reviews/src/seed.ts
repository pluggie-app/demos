import { pathToFileURL } from "node:url";
import { z } from "zod";
import { parseEnv } from "./env.js";
import { ApiError, send } from "./http.js";
import { REVIEWS, requestsFor } from "./requests.js";

const installedSchema = z.object({
  id: z.string(),
  version: z.string(),
  grants: z.array(z.string()),
});
const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const reviewSchema = z.object({
  id: z.string(),
  subject: z.string(),
  rating: z.number(),
  status: z.string(),
});
const listSchema = z.object({ reviews: z.array(reviewSchema) });

const out = (line: string): void => void process.stdout.write(`${line}\n`);

export async function seed(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const cfg = parseEnv(env);
  const manage = requestsFor(cfg, null);

  out("1. a database, then Content (the plugin needs it) and Webhooks (they deliver its events)");
  try {
    await send("services.add postgres", manage.addDatabase(), z.unknown());
  } catch (err) {
    // 409: the environment already has one (a re-run, or an app made with a database).
    if (!(err instanceof ApiError && err.status === 409)) throw err;
  }
  for (const feature of ["content", "webhooks"] as const) {
    await send(`features.on ${feature}`, manage.featureOn(feature), z.unknown());
  }

  out("2. install (Pluggie fetches and checks the manifest)");
  let installed: z.infer<typeof installedSchema>;
  try {
    installed = await send("plugins.install", manage.install(), installedSchema);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 409)) throw err;
    installed = await send("plugins.get", manage.get(), installedSchema);
    out("  already installed");
  }
  out(`  ${installed.id}@${installed.version}, grants: ${installed.grants.join(", ")}`);

  out("3. enable, approving the grants it asks for");
  // The answer holds the events secret once; it is not read or printed. See the QUICKSTART to fetch it.
  await send("plugins.enable", manage.enable(installed.grants), z.unknown());

  const minted = await send("environmentTokens.create", manage.mintToken(), mintedSchema);
  const r = requestsFor(cfg, minted.token);
  try {
    out("4. submit reviews through the gateway");
    for (const review of REVIEWS) {
      let saved = await send("reviews.submit", r.submit(review), reviewSchema);
      if (saved.status === "pending") {
        saved = await send("reviews.approve", r.approve(saved.id), reviewSchema);
      }
      out(`  ${saved.rating}/5 ${saved.subject}: ${saved.status}`);
    }
    out("5. read one product's reviews");
    const list = await send("reviews.list", r.list("demo-mug"), listSchema);
    out(`  demo-mug has ${list.reviews.length} published review(s)`);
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
