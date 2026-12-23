import { z } from "zod";

export const envSchema = z.object({
  PLUGGIE_URL: z.url(),
  /** A personal management token (tokens.manage, services.manage, config). Never committed. */
  PLUGGIE_TOKEN: z.string().min(1),
  PLUGGIE_APP_ID: z.string().min(1),
  PLUGGIE_ENVIRONMENT: z.string().min(1).default("dev"),
  /** The deployed Worker's origin; when set, the seed registers the scheduled jobs against it. */
  WORKER_URL: z.url().optional(),
  /** The Worker's JOB_KEY secret; the cron jobs send it. Required with WORKER_URL. */
  JOB_KEY: z.string().min(8).optional(),
});

export interface Config {
  /** The API origin without a trailing slash. */
  baseUrl: string;
  token: string;
  appId: string;
  environment: string;
  workerUrl: string | undefined;
  jobKey: string | undefined;
}

/** Parses the process environment once; a bad value stops the run with every problem listed. */
export function parseEnv(env: Readonly<Record<string, string | undefined>>): Config {
  const blank = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = envSchema.safeParse(blank);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid environment (see .env.example):\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  if (c.WORKER_URL && !c.JOB_KEY) throw new Error("JOB_KEY is required when WORKER_URL is set");
  return {
    baseUrl: c.PLUGGIE_URL.replace(/\/+$/, ""),
    token: c.PLUGGIE_TOKEN,
    appId: c.PLUGGIE_APP_ID,
    environment: c.PLUGGIE_ENVIRONMENT,
    workerUrl: c.WORKER_URL?.replace(/\/+$/, ""),
    jobKey: c.JOB_KEY,
  };
}
