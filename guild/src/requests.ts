import type { Config } from "./env.js";
import { buildRequest, type ApiRequest, type Method } from "./http.js";

export const CHANNELS = ["general", "random", "builders"] as const;
export type ChannelName = (typeof CHANNELS)[number];

export const MEMBERS: readonly string[] = ["ada", "grace", "linus"];

/** Management requests (a personal token); the seed is the only caller. */
export function manageRequests(cfg: Config, token: string) {
  const base = `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;
  const manage = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${base}${path}`, token, body);
  return {
    featureOn: () => manage("PUT", "/features/realtime", {}),
    configPlan: (document: unknown) => manage("POST", "/config/plan", { document }),
    configApply: (document: unknown, planHash: string) =>
      manage("POST", "/config/apply", { document, planHash, confirm: true }),
    mintToken: () => manage("POST", "/tokens", { label: "demo-guild-seed", scope: "mcp" }),
    revokeToken: (id: string) => manage("DELETE", `/tokens/${encodeURIComponent(id)}`),
  };
}

/** Realtime operations through the gateway (an environment token); never built in the browser. */
export function realtimeRequests(cfg: Config, token: string) {
  const svc = `${cfg.baseUrl}/api/v1/_svc/realtime`;
  const call = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${svc}${path}`, token, body);
  const room = `/rooms/${encodeURIComponent(cfg.guildId)}`;
  return {
    createRoom: () =>
      call("POST", "/rooms", { id: cfg.guildId, kind: "small", name: "Pluggie guild" }),
    addMembers: (userIds: readonly string[]) => call("POST", `${room}/members`, { userIds }),
    listMembers: () => call("GET", `${room}/members`),
    publishTo: (channel: string, data: unknown) => call("POST", "/publish", { channel, data }),
    connectToken: (userId: string) => call("POST", "/tokens/connect", { userId }),
    typing: (userId: string) => call("POST", `${room}/typing`, { userId }),
    read: (userId: string, offset: number) => call("POST", `${room}/read`, { userId, offset }),
    receipts: () => call("GET", `${room}/receipts`),
  };
}
