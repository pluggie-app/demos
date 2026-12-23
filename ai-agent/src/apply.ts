import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { parseEnv, type Config } from "./env.js";
import { ApiError, send } from "./http.js";
import { serviceSteps } from "./requests.js";
import { parseSpec } from "./spec.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const run = promisify(execFile);

const out = (line: string): void => void process.stdout.write(`${line}\n`);

/** Runs one `pluggie` command and returns what it printed. */
export type Cli = (args: readonly string[]) => Promise<string>;

/** `PLUGGIE_CLI` is the command, e.g. `pluggie` or `npx tsx apps/cli/src/main.ts`; the token travels in the environment. */
export function spawnCli(cfg: Config, command = "pluggie"): Cli {
  const [bin = "pluggie", ...lead] = command.split(/\s+/).filter(Boolean);
  const env = { ...process.env, PLUGGIE_API_URL: cfg.baseUrl, PLUGGIE_TOKEN: cfg.token };
  return async (args) => {
    const { stdout } = await run(bin, [...lead, "-a", cfg.appId, "-e", cfg.environment, ...args], {
      env,
      maxBuffer: 16 << 20,
    });
    return stdout;
  };
}

/** `do <op> key=value …`: every value is JSON, as the CLI reads it. */
const doOp = (op: string, inputs: Record<string, unknown>): string[] => [
  "--json",
  "do",
  op,
  ...Object.entries(inputs).map(([k, v]) => `${k}=${JSON.stringify(v)}`),
];

export async function apply(
  env: Readonly<Record<string, string | undefined>>,
  files = { platform: "pluggie.yaml", services: "services.yaml" },
  cli: Cli = spawnCli(parseEnv(env), env["PLUGGIE_CLI"]),
): Promise<void> {
  const cfg = parseEnv(env);
  const spec = parseSpec(
    await readFile(files.platform, "utf8"),
    await readFile(files.services, "utf8"),
    { AGENT_URL: cfg.agentUrl },
  );
  const ids = { appId: cfg.appId, env: cfg.environment };

  out("1. features on (pluggie do features.on)");
  for (const feature of spec.services.features) {
    const uses = feature === "content" && cfg.database ? { uses: { database: cfg.database } } : {};
    await cli(doOp("features.on", { ...ids, feature, ...uses }));
    out(`  ${feature}`);
  }

  out("2. config: collections (pluggie config apply)");
  await cli(["--json", "config", "apply", "-f", files.platform, "--confirm"]);
  out("  applied");

  out("3. services (one operation per resource; a conflict means it exists)");
  const minted = mintedSchema.parse(
    JSON.parse(
      await cli(
        doOp("environmentTokens.create", { ...ids, label: "ai-agent-apply", scope: "mcp" }),
      ),
    ),
  );
  try {
    for (const step of serviceSteps(cfg, minted.token, spec.services)) {
      try {
        await send(step.name, step.request, z.unknown());
        out(`  ${step.name}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) out(`  ${step.name}: exists, skipped`);
        else throw err;
      }
    }
  } finally {
    await cli(doOp("environmentTokens.revoke", { ...ids, tokenId: minted.info.id }));
  }
  out("done");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  apply(process.env).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
