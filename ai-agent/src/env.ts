import { z } from "zod";

export const envSchema = z.object({
  PLUGGIE_URL: z.url(),
  /** A personal management token (tokens.manage, services.manage, config.apply). Never committed. */
  PLUGGIE_TOKEN: z.string().min(1),
  PLUGGIE_APP_ID: z.string().min(1),
  PLUGGIE_ENVIRONMENT: z.string().min(1).default("dev"),
  /** Where the agent is served; the nightly re-index job posts to `${AGENT_URL}/hooks/reindex`. */
  AGENT_URL: z.url(),
  /** Only when the environment has more than one database: the one Content should use. */
  PLUGGIE_DATABASE: z.string().min(1).optional(),
});

export interface Config {
  /** The API origin without a trailing slash. */
  baseUrl: string;
  token: string;
  appId: string;
  environment: string;
  /** The agent origin without a trailing slash. */
  agentUrl: string;
  database: string | undefined;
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
    agentUrl: c.AGENT_URL.replace(/\/+$/, ""),
    database: c.PLUGGIE_DATABASE,
  };
}
