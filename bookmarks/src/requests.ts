import type { Config } from "./env.js";
import { buildRequest, type ApiRequest, type Method } from "./http.js";

export const SERVICE_ID = "bookmarks";

export const BOOKMARKS: readonly { url: string; title: string }[] = [
  { url: "https://example.com/", title: "Example Domain" },
  { url: "https://pluggie.app/", title: "Pluggie" },
  { url: "https://developer.mozilla.org/", title: "MDN Web Docs" },
];

/** The management and gateway requests of one run. `gatewayToken` is null until it is minted. */
export function requestsFor(cfg: Config, gatewayToken: string | null) {
  const manageBase = `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;
  const manage = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${manageBase}${path}`, cfg.token, body);
  const svc = (method: Method, path: string, body?: unknown): ApiRequest => {
    if (gatewayToken === null) throw new Error("the gateway token is not minted yet");
    return buildRequest(
      method,
      `${cfg.baseUrl}/api/v1/_svc/${SERVICE_ID}${path}`,
      gatewayToken,
      body,
    );
  };

  return {
    register: () =>
      manage("POST", "/external-services", {
        id: SERVICE_ID,
        url: cfg.serviceUrl,
        name: "Bookmarks",
        description: "The service kit's sample: save, list and remove bookmarks.",
        timeoutMs: 15_000,
      }),
    mintToken: () => manage("POST", "/tokens", { label: "demo-bookmarks-seed", scope: "mcp" }),
    revokeToken: (tokenId: string) => manage("DELETE", `/tokens/${encodeURIComponent(tokenId)}`),
    create: (b: { url: string; title: string }) => svc("POST", "/bookmarks", b),
    list: () => svc("GET", "/bookmarks?limit=50"),
  };
}
