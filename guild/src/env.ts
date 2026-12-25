import { z } from "zod";

const base = {
  PLUGGIE_URL: z.url(),
  PLUGGIE_APP_ID: z.string().min(1),
  PLUGGIE_ENVIRONMENT: z.string().min(1).default("dev"),
  GUILD_ID: z
    .string()
    .regex(/^[A-Za-z0-9_.=-]{1,64}$/)
    .default("guild-demo"),
};

const seedSchema = z.object({
  ...base,
  /** A personal management token (features, config and tokens). Never committed. */
  PLUGGIE_TOKEN: z.string().min(1),
});

const serverSchema = z.object({
  ...base,
  /** An environment token. It stays on the server: the browser only ever gets a connection token. */
  PLUGGIE_API_KEY: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(3600),
});

export interface Config {
  /** The API origin without a trailing slash. */
  baseUrl: string;
  appId: string;
  environment: string;
  guildId: string;
}
export interface SeedConfig extends Config {
  token: string;
}
export interface ServerConfig extends Config {
  apiKey: string;
  port: number;
}

type Env = Readonly<Record<string, string | undefined>>;

function parse<S extends z.ZodType>(schema: S, env: Env): z.infer<S> {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid environment (see .env.example):\n${lines.join("\n")}`);
  }
  return parsed.data;
}

/** Parses the process environment once; a bad value stops the run with every problem listed. */
export function parseSeedEnv(env: Env): SeedConfig {
  const c = parse(seedSchema, env);
  return {
    baseUrl: c.PLUGGIE_URL.replace(/\/+$/, ""),
    appId: c.PLUGGIE_APP_ID,
    environment: c.PLUGGIE_ENVIRONMENT,
    guildId: c.GUILD_ID,
    token: c.PLUGGIE_TOKEN,
  };
}

export function parseServerEnv(env: Env): ServerConfig {
  const c = parse(serverSchema, env);
  return {
    baseUrl: c.PLUGGIE_URL.replace(/\/+$/, ""),
    appId: c.PLUGGIE_APP_ID,
    environment: c.PLUGGIE_ENVIRONMENT,
    guildId: c.GUILD_ID,
    apiKey: c.PLUGGIE_API_KEY,
    port: c.PORT,
  };
}
