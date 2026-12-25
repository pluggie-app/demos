import type { Config } from "./env";
import { buildRequest, type ApiRequest, type Method } from "./http";
import { TEMPLATES } from "./ride/templates";
import { CHARGES_ACCOUNT, LEDGER_UNIT, PLATFORM_ACCOUNT, driverAccount } from "./ride/model";
import { POOL } from "./ride/dispatch";
import type { DriverData, ZoneData } from "./ride/model";

export interface SeedDriver extends Omit<DriverData, "rating" | "trip_count"> {
  rating: number;
  trip_count: number;
}

export const ZONE: ZoneData = {
  name: "Dubai",
  slug: "dubai",
  // Fils: AED 6 base, 2.20 per km, 0.45 per minute, 12 minimum.
  base_fare: 600,
  per_km: 220,
  per_min: 45,
  min_fare: 1200,
  surge: 1,
  center_lat: 25.15,
  center_lng: 55.2,
};

export const DRIVERS: readonly SeedDriver[] = [
  {
    name: "Khalid Mansoor",
    handle: "khalid",
    vehicle: "Toyota Camry",
    plate: "DXB A 4821",
    tier: "economy",
    lat: 25.0805,
    lng: 55.1403,
    rating: 4.9,
    trip_count: 1284,
  },
  {
    name: "Reem Haddad",
    handle: "reem",
    vehicle: "Nissan Altima",
    plate: "DXB K 9034",
    tier: "economy",
    lat: 25.118,
    lng: 55.2007,
    rating: 4.8,
    trip_count: 902,
  },
  {
    name: "Tariq Aziz",
    handle: "tariq",
    vehicle: "Lexus ES 350",
    plate: "DXB B 1177",
    tier: "comfort",
    lat: 25.1853,
    lng: 55.2619,
    rating: 4.95,
    trip_count: 640,
  },
  {
    name: "Noor Bashir",
    handle: "noor",
    vehicle: "Kia Carnival",
    plate: "DXB M 5560",
    tier: "xl",
    lat: 25.1972,
    lng: 55.2744,
    rating: 4.7,
    trip_count: 411,
  },
  {
    name: "Imran Siddiqui",
    handle: "imran",
    vehicle: "Toyota Corolla",
    plate: "DXB R 2209",
    tier: "economy",
    lat: 25.2532,
    lng: 55.3657,
    rating: 4.6,
    trip_count: 233,
  },
  {
    name: "Salma Yusuf",
    handle: "salma",
    vehicle: "Hyundai Sonata",
    plate: "DXB T 7718",
    tier: "economy",
    lat: 25.1124,
    lng: 55.1387,
    rating: 4.85,
    trip_count: 1010,
  },
];

/** Online at the start: all but Imran, who is off shift. */
export const ONLINE_AT_START = new Set(["khalid", "reem", "tariq", "noor", "salma"]);

/** Cron job: recompute surge every 5 minutes. Dispatch itself times offers out and moves on. */
export const JOBS = [
  { name: "wayfare-surge-recompute", cron: "*/5 * * * *", path: "/api/jobs/surge" },
] as const;

/** Builds the requests of one run; pure, so a test can check each URL, header and body. */
export function requestsFor(cfg: Config, gatewayToken: string | null) {
  const envBase = `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;
  const manage = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${envBase}${path}`, cfg.token, body);
  const need = (): string => {
    if (gatewayToken === null) throw new Error("the gateway token is not minted yet");
    return gatewayToken;
  };
  const svc = (service: string, method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${cfg.baseUrl}/api/v1/_svc/${service}${path}`, need(), body);
  const mcp = (tool: string, args: Record<string, unknown>): ApiRequest =>
    buildRequest("POST", `${cfg.baseUrl}/api/mcp`, need(), {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    });

  return {
    mintToken: () => manage("POST", "/tokens", { label: "wayfare-seed", scope: "mcp" }),
    revokeToken: (tokenId: string) => manage("DELETE", `/tokens/${encodeURIComponent(tokenId)}`),

    onboardMerchant: () => svc("payments", "POST", "/merchant/onboard", {}),
    createLedgerAccount: (key: string, allowNegative = false) =>
      svc("ledger", "POST", "/accounts", { key, unit: LEDGER_UNIT, allowNegative }),
    ledgerAccounts: () => [
      { key: PLATFORM_ACCOUNT, allowNegative: false },
      { key: CHARGES_ACCOUNT, allowNegative: true },
      ...DRIVERS.map((d) => ({ key: driverAccount(d.handle), allowNegative: false })),
    ],
    createTemplate: (t: (typeof TEMPLATES)[number]) =>
      svc("notify", "POST", "/templates", {
        key: t.key,
        transactional: true,
        variables: Object.fromEntries(t.variables.map((v) => [v, { type: "string" }])),
        content: { in_app: { title: t.title, body: t.body } },
      }),
    countZones: () => mcp("count_entries", { collection: "zones" }),
    countDrivers: () => mcp("count_entries", { collection: "drivers" }),
    createZone: () => mcp("create_entry", { collection: "zones", data: ZONE }),
    createDriver: (d: SeedDriver) => mcp("create_entry", { collection: "drivers", data: d }),
    putAgent: (d: SeedDriver) =>
      svc("dispatch", "PUT", `/agents/${encodeURIComponent(d.handle)}`, {
        id: d.handle,
        pool: POOL,
        status: ONLINE_AT_START.has(d.handle) ? "online" : "offline",
        tags: [d.tier],
      }),
    locateAgent: (d: SeedDriver) =>
      svc("dispatch", "POST", `/agents/${encodeURIComponent(d.handle)}/location`, {
        id: d.handle,
        lat: d.lat,
        lng: d.lng,
      }),
    createJob: (job: (typeof JOBS)[number]) => {
      if (!cfg.workerUrl || !cfg.jobKey)
        throw new Error("WORKER_URL and JOB_KEY are required for jobs");
      return svc("jobs", "POST", "", {
        name: job.name,
        triggers: [{ kind: "cron", cron: job.cron, timezone: "Asia/Dubai", input: {} }],
        action: {
          kind: "webhook",
          url: `${cfg.workerUrl}${job.path}`,
          method: "POST",
          headers: { "x-job-key": cfg.jobKey },
          body: {},
        },
        retry: { attempts: 2, backoffMs: 2000 },
        timeoutMs: 20000,
        enabled: true,
      });
    },
  };
}

export type Requests = ReturnType<typeof requestsFor>;
