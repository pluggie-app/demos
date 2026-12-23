import { z } from "zod";

/** Cloudflare's published Turnstile test pair: the site key renders a widget and the secret accepts any token. */
export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
export const TURNSTILE_TEST_SECRET = "1x0000000000000000000000000000000AA";

const blankToUndefined = (v: unknown): unknown => (v === "" ? undefined : v);

export const envSchema = z.object({
  PLUGGIE_URL: z.url(),
  /** A personal management token. Never committed. */
  PLUGGIE_TOKEN: z.string().min(1),
  PLUGGIE_APP_ID: z.string().min(1),
  PLUGGIE_ENVIRONMENT: z.string().min(1).default("production"),
  TURNSTILE_SITE_KEY: z.preprocess(
    blankToUndefined,
    z.string().min(1).default(TURNSTILE_TEST_SITE_KEY),
  ),
  TURNSTILE_SECRET: z.preprocess(
    blankToUndefined,
    z.string().min(1).default(TURNSTILE_TEST_SECRET),
  ),
  WORKER_URL: z.preprocess(blankToUndefined, z.url().optional()),
  CRON_SECRET: z.preprocess(blankToUndefined, z.string().min(16).optional()),
});

export interface Config {
  /** The API origin without a trailing slash. */
  baseUrl: string;
  token: string;
  appId: string;
  environment: string;
  turnstileSiteKey: string;
  turnstileSecret: string;
  /** The deployed web app's origin, when the follow-up digest job should call it. */
  workerUrl: string | null;
  cronSecret: string | null;
}

/** Parses the process environment once; a bad value stops the run with every problem listed. */
export function parseEnv(env: Readonly<Record<string, string | undefined>>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid environment (see .env.example):\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  if ((c.WORKER_URL === undefined) !== (c.CRON_SECRET === undefined)) {
    throw new Error(
      "invalid environment: WORKER_URL and CRON_SECRET are set together or not at all",
    );
  }
  return {
    baseUrl: c.PLUGGIE_URL.replace(/\/+$/, ""),
    token: c.PLUGGIE_TOKEN,
    appId: c.PLUGGIE_APP_ID,
    environment: c.PLUGGIE_ENVIRONMENT,
    turnstileSiteKey: c.TURNSTILE_SITE_KEY,
    turnstileSecret: c.TURNSTILE_SECRET,
    workerUrl: c.WORKER_URL === undefined ? null : c.WORKER_URL.replace(/\/+$/, ""),
    cronSecret: c.CRON_SECRET ?? null,
  };
}
