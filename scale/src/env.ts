import { z } from "zod";

const envSchema = z.object({
  /** This machine only: a million events never go to a shared or production host by mistake. */
  PLUGGIE_URL: z
    .url({
      protocol: /^https?$/,
      hostname: /^(localhost|127\.0\.0\.1|\[::1\])$/,
      error: "must be this machine (http://localhost); reach another stack through an SSH tunnel",
    })
    .default("http://localhost:3300"),
  /** An environment token. Never committed, never printed. */
  PLUGGIE_KEY: z.string().min(1),
  DEMO_EVENTS: z.coerce.number().int().min(1000).max(1_000_000).default(1_000_000),
});

export interface Config {
  /** Scale's own path on the public API, without a trailing slash. */
  scaleUrl: string;
  key: string;
  events: number;
}

/** Parses the process environment once; a bad value stops the run with every problem listed. */
export function parseEnv(env: Readonly<Record<string, string | undefined>>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid environment (see .env.example):\n${lines.join("\n")}`);
  }
  const { PLUGGIE_URL, PLUGGIE_KEY, DEMO_EVENTS } = parsed.data;
  return {
    scaleUrl: `${PLUGGIE_URL.replace(/\/+$/, "")}/api/v1/_svc/scale`,
    key: PLUGGIE_KEY,
    events: DEMO_EVENTS,
  };
}
