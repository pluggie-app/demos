import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { createApp } from "./app.js";
import { parseServerEnv } from "./env.js";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = parseServerEnv(process.env);
  createServer(createApp({ cfg })).listen(cfg.port, () => {
    process.stdout.write(`guild on http://localhost:${cfg.port}\n`);
  });
}
