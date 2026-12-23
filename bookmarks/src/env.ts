import { z } from "zod";

export const envSchema = z.object({
  PLUGGIE_URL: z.url(),
  /** A personal management token (tokens.manage, services.manage). Never committed. */
  PLUGGIE_TOKEN: z.string().min(1),
  PLUGGIE_APP_ID: z.string().min(1),
  PLUGGIE_ENVIRONMENT: z.string().min(1).default("dev"),
  /** The service origin as the gateway reaches it (from inside Docker: host.docker.internal). */
  SERVICE_URL: z.url().default("http://host.docker.internal:3000"),
});

export interface Config {
  /** The API origin without a trailing slash. */
  baseUrl: string;
  token: string;
  appId: string;
  environment: string;
  serviceUrl: string;
}

/** Parses the process environment once; a bad value stops the run with every problem listed. */
export function parseEnv(env: Readonly<Record<string, string | undefined>>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid environment (see .env.example):\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  return {
    baseUrl: c.PLUGGIE_URL.replace(/\/+$/, ""),
    token: c.PLUGGIE_TOKEN,
    appId: c.PLUGGIE_APP_ID,
    environment: c.PLUGGIE_ENVIRONMENT,
    serviceUrl: c.SERVICE_URL.replace(/\/+$/, ""),
  };
}
