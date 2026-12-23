import type { Config } from "./env.js";
import { buildRequest, type ApiRequest, type Method } from "./http.js";

export const PLUGIN_ID = "reviews";

export const REVIEWS: readonly { subject: string; rating: number; body: string }[] = [
  { subject: "demo-mug", rating: 5, body: "Keeps my coffee hot for an hour." },
  { subject: "demo-mug", rating: 4, body: "Good size, the handle is a little small." },
  { subject: "demo-tee", rating: 3, body: "Fits well; the print faded after a few washes." },
];

/** The management and plugin-gateway requests of one run. `gatewayToken` is null until it is minted. */
export function requestsFor(cfg: Config, gatewayToken: string | null) {
  const manageBase = `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;
  const manage = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${manageBase}${path}`, cfg.token, body);
  const plugin = (method: Method, path: string, body?: unknown): ApiRequest => {
    if (gatewayToken === null) throw new Error("the gateway token is not minted yet");
    return buildRequest(
      method,
      `${cfg.baseUrl}/api/v1/_plugin/${PLUGIN_ID}${path}`,
      gatewayToken,
      body,
    );
  };

  return {
    addDatabase: () => manage("POST", "/services", { service: "postgres" }),
    featureOn: (feature: "content" | "webhooks") => manage("PUT", `/features/${feature}`, {}),
    install: () => manage("POST", "/plugins", { endpoint: cfg.pluginUrl }),
    get: () => manage("GET", `/plugins/${PLUGIN_ID}`),
    enable: (approveGrants: readonly string[]) =>
      manage("POST", `/plugins/${PLUGIN_ID}/enable`, { approveGrants }),
    mintToken: () => manage("POST", "/tokens", { label: "demo-reviews-seed", scope: "mcp" }),
    revokeToken: (tokenId: string) => manage("DELETE", `/tokens/${encodeURIComponent(tokenId)}`),
    submit: (r: { subject: string; rating: number; body: string }) => plugin("POST", "/submit", r),
    approve: (id: string) => plugin("POST", "/approve", { id }),
    list: (subject: string) =>
      plugin("GET", `/list?status=approved&subject=${encodeURIComponent(subject)}`),
  };
}
