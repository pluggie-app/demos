import { createServer } from "node:http";
import { depsFromEnv, handle } from "./agent/app.js";

const env = {
  PLUGGIE_API_URL: process.env.PLUGGIE_URL,
  PLUGGIE_TOKEN: process.env.AGENT_ENV_TOKEN,
  ADMIN_KEY: process.env.ADMIN_KEY,
};
const deps = depsFromEnv(env);
const port = Number(process.env.PORT ?? 8787);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(`http://localhost:${port}${req.url ?? "/"}`, {
    method: req.method,
    headers: Object.fromEntries(
      Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
    ),
    body: hasBody ? Buffer.concat(chunks) : undefined,
  });
  const response = await handle(request, deps);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => process.stdout.write(`Beacon Support on http://localhost:${port}\n`));
