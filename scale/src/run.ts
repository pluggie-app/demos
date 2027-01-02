import { randomBytes } from "node:crypto";
import { scaleApi } from "./api.js";
import { runDemo } from "./demo.js";
import { parseEnv } from "./env.js";

const config = parseEnv(process.env);
const stop = new AbortController();
process.once("SIGINT", () => {
  console.log("stopping");
  stop.abort();
});

const deps = {
  api: scaleApi(config.scaleUrl, config.key),
  print: (line: string) => console.log(line),
  now: () => performance.timeOrigin + performance.now(),
  prefix: `demo-${randomBytes(4).toString("hex")}`,
};
try {
  await runDemo(deps, config.events, stop.signal);
} catch (e) {
  if (!stop.signal.aborted) throw e;
  process.exitCode = 130;
}
