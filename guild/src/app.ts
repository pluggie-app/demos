import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  announceBodySchema,
  loginBodySchema,
  readBodySchema,
  receiptSchema,
  sendBodySchema,
  CHANNEL_NAMES,
  type GuildState,
  type StoredMessage,
} from "../web/protocol.js";
import type { ServerConfig } from "./env.js";
import { ApiError, send, type ApiRequest } from "./http.js";
import { realtimeRequests } from "./requests.js";

const COOKIE = "guild_sid";
const KEPT_MESSAGES = 500;

const publishedSchema = z.object({ offset: z.number().int().min(0) });
const membersSchema = z.object({ items: z.array(z.object({ userId: z.string() })) });
const receiptsSchema = z.object({ items: z.array(receiptSchema) });

export interface AppDeps {
  cfg: ServerConfig;
  fetchFn?: typeof fetch;
  now?: () => Date;
  newId?: () => string;
  /** Reads a file of the front end; `public/` holds index.html and the built app.js. */
  readPublic?: (name: string) => Promise<Buffer>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const STATIC: Readonly<Record<string, { file: string; type: string }>> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
};

/**
 * The guild's backend. It holds the API key and the message store; the browser gets a
 * connection token from `GET /api/token` and talks to the realtime engine directly with it.
 */
export function createApp(deps: AppDeps) {
  const { cfg } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  const readPublic =
    deps.readPublic ?? ((name: string) => readFile(new URL(`../public/${name}`, import.meta.url)));
  const rt = realtimeRequests(cfg, cfg.apiKey);
  const sessions = new Map<string, string>();
  const messages: StoredMessage[] = [];

  const call = <S extends z.ZodType>(step: string, req: ApiRequest, schema: S) =>
    send(step, req, schema, fetchFn);

  async function body<S extends z.ZodType>(req: IncomingMessage, schema: S): Promise<z.infer<S>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const part = Buffer.from(chunk as Uint8Array);
      size += part.length;
      if (size > 16_384) throw new HttpError(413, "body too large");
      chunks.push(part);
    }
    let json: unknown;
    try {
      json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new HttpError(400, "body is not JSON");
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
    return parsed.data;
  }

  function userOf(req: IncomingMessage): string {
    const sid = /(?:^|;\s*)guild_sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    const user = sid === undefined ? undefined : sessions.get(sid);
    if (user === undefined) throw new HttpError(401, "sign in first");
    return user;
  }

  async function state(user: string): Promise<GuildState> {
    const [members, receipts] = await Promise.all([
      call("rooms.members.list", rt.listMembers(), membersSchema),
      call("rooms.receipts", rt.receipts(), receiptsSchema),
    ]);
    return {
      user,
      guild: { id: cfg.guildId, room: `_room:${cfg.guildId}`, announce: "announce:all" },
      channels: [...CHANNEL_NAMES],
      members: members.items.map((m) => m.userId),
      receipts: receipts.items,
      messages,
    };
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    const path = new URL(req.url ?? "/", "http://guild.local").pathname;
    const key = `${req.method ?? "GET"} ${path}`;
    switch (key) {
      case "POST /api/login": {
        const { name } = await body(req, loginBodySchema);
        await call("rooms.members.add", rt.addMembers([name]), z.unknown());
        const sid = newId();
        sessions.set(sid, name);
        res.setHeader("set-cookie", `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/`);
        return { user: name };
      }
      case "GET /api/state":
        return state(userOf(req));
      case "GET /api/token": {
        // The one place a connection token is minted; the API key never leaves this process.
        const user = userOf(req);
        return call("tokens.connect", rt.connectToken(user), z.unknown());
      }
      case "POST /api/messages": {
        const user = userOf(req);
        const input = await body(req, sendBodySchema);
        const message = {
          type: "message" as const,
          id: newId(),
          channel: input.channel,
          author: user,
          text: input.text,
          at: now().toISOString(),
        };
        const { offset } = await call(
          "realtime.publish",
          rt.publishTo(`_room:${cfg.guildId}`, message),
          publishedSchema,
        );
        const stored: StoredMessage = {
          id: message.id,
          channel: message.channel,
          author: message.author,
          text: message.text,
          at: message.at,
          offset,
        };
        messages.push(stored);
        if (messages.length > KEPT_MESSAGES) messages.shift();
        return stored;
      }
      case "POST /api/typing":
        await call("rooms.typing", rt.typing(userOf(req)), z.unknown());
        return {};
      case "POST /api/read": {
        const user = userOf(req);
        const { offset } = await body(req, readBodySchema);
        await call("rooms.read", rt.read(user, offset), z.unknown());
        return {};
      }
      case "POST /api/announce": {
        const author = userOf(req);
        const { text } = await body(req, announceBodySchema);
        await call(
          "realtime.publish",
          rt.publishTo("announce:all", { type: "announce", author, text, at: now().toISOString() }),
          z.unknown(),
        );
        return {};
      }
      default:
        throw new HttpError(404, "not found");
    }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://guild.local").pathname;
    const asset = req.method === "GET" ? STATIC[path] : undefined;
    try {
      if (asset !== undefined) {
        res.writeHead(200, { "content-type": asset.type });
        res.end(await readPublic(asset.file));
        return;
      }
      const answer = await route(req, res);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    } catch (err) {
      const status = err instanceof HttpError ? err.status : err instanceof ApiError ? 502 : 500;
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    }
  };
}
