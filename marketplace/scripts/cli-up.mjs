// Drives the Pluggie-side setup through the `pluggie` CLI (`pluggie do <operation>`).
// What the CLI has no operation for (catalog, media, jobs) stays in `npm run up`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { PLUGGIE_URL, PLUGGIE_TOKEN, PLUGGIE_APP_ID, PLUGGIE_ENVIRONMENT = "dev" } = process.env;
const bin = process.env.PLUGGIE_CLI ?? "pluggie";
for (const [k, v] of Object.entries({ PLUGGIE_URL, PLUGGIE_TOKEN, PLUGGIE_APP_ID })) {
  if (!v) throw new Error(`${k} is not set (see .env.example)`);
}
const [exe, ...pre] = bin.split(" ");

function pluggie(operation, inputs) {
  const run = spawnSync(
    exe,
    [...pre, "--api-url", PLUGGIE_URL, "--json", "do", operation, ...inputs],
    {
      encoding: "utf8",
      env: process.env,
      shell: process.platform === "win32" && exe === "pluggie",
    },
  );
  if (run.status !== 0)
    throw new Error(`pluggie do ${operation} failed: ${run.stderr || run.stdout}`);
  return JSON.parse(run.stdout);
}

// Inputs go through a file (`-d @file`) so no shell quoting touches the YAML.
const scratch = mkdtempSync(join(tmpdir(), "loomhaven-"));
function data(name, value) {
  const file = join(scratch, name);
  writeFileSync(file, JSON.stringify(value));
  return ["-d", `@${file.replaceAll("\\", "/")}`];
}

const target = [`appId=${PLUGGIE_APP_ID}`, `env=${PLUGGIE_ENVIRONMENT}`];

const identity = pluggie("environments.config.export", target);
console.log(`environment reachable; export has ${identity.yaml.split("\n").length} lines`);

const yaml = readFileSync(new URL("../pluggie.yaml", import.meta.url), "utf8");
const plan = pluggie("environments.config.plan", [...target, ...data("plan.json", { yaml })]);
console.log(`pluggie.yaml plan: ${JSON.stringify(plan.changes ?? plan).slice(0, 200)}`);
if (plan.hash && (plan.changes?.length ?? 0) > 0) {
  pluggie("environments.config.apply", [
    ...target,
    ...data("apply.json", { yaml, hash: plan.hash }),
  ]);
  console.log("pluggie.yaml applied");
}

for (const feature of ["media", "catalog", "payments", "notify", "jobs", "webhooks", "content"]) {
  pluggie("features.on", [...target, `feature=${feature}`]);
  console.log(`feature on: ${feature}`);
}
