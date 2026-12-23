import { z } from "zod";
import { buildRequest, type ApiRequest } from "./http.js";

function withAccept(req: ApiRequest): ApiRequest {
  return { ...req, headers: { ...req.headers, accept: "application/json, text/event-stream" } };
}

/** Builds the requests of one run against one environment; pure, so a test can check each one. */
export function requestsFor(baseUrl: string, appId: string, environment: string) {
  const env = `${baseUrl}/api/manage/v1/apps/${encodeURIComponent(appId)}/environments/${encodeURIComponent(environment)}`;
  const svcUrl = (service: string, path: string) => `${baseUrl}/api/v1/_svc/${service}${path}`;
  const enc = encodeURIComponent;

  return {
    manage: {
      featureOn: (token: string, feature: string): ApiRequest =>
        buildRequest("PUT", `${env}/features/${enc(feature)}`, token, {}),
      mintToken: (token: string, label: string): ApiRequest =>
        buildRequest("POST", `${env}/tokens`, token, { label, scope: "mcp" }),
      revokeToken: (token: string, id: string): ApiRequest =>
        buildRequest("DELETE", `${env}/tokens/${enc(id)}`, token),
      configPlan: (token: string, document: unknown): ApiRequest =>
        buildRequest("POST", `${env}/config/plan`, token, { document }),
      configApply: (token: string, document: unknown, planHash: string): ApiRequest =>
        buildRequest("POST", `${env}/config/apply`, token, { document, planHash, confirm: true }),
    },
    service: {
      create: (token: string, service: string, path: string, body: unknown): ApiRequest =>
        buildRequest("POST", svcUrl(service, path), token, body),
      update: (
        token: string,
        service: string,
        path: string,
        body: unknown,
        method: "PUT" | "PATCH" = "PATCH",
      ): ApiRequest => buildRequest(method, svcUrl(service, path), token, body),
      get: (token: string, service: string, path: string): ApiRequest =>
        buildRequest("GET", svcUrl(service, path), token),
    },
    /** Calls a deployed function with a project token. */
    invoke: (token: string, name: string, body: unknown): ApiRequest =>
      buildRequest("POST", `${baseUrl}/api/v1/_fn/${enc(name)}`, token, body),
    /** One MCP tool call over JSON-RPC (the one tool without a REST route here: delete_function). */
    mcp: (token: string, tool: string, args: Record<string, unknown>): ApiRequest =>
      withAccept(
        buildRequest("POST", `${baseUrl}/api/mcp`, token, {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: args },
        }),
      ),
  };
}

export const MintedToken = z.object({
  token: z.string().min(1),
  info: z.object({ id: z.string() }),
});
export const ConfigPlan = z.object({ hash: z.string() }).passthrough();
/** A JSON-RPC answer to tools/call; a refused tool still answers 200 with isError set. */
export const McpAnswer = z.looseObject({
  result: z.looseObject({
    isError: z.boolean().optional(),
    content: z.array(z.looseObject({ text: z.string().optional() })).optional(),
  }),
});

export function mcpText(step: string, answer: z.infer<typeof McpAnswer>): string {
  const text = answer.result.content?.[0]?.text ?? "";
  if (answer.result.isError) throw new Error(`${step} refused: ${text.slice(0, 400)}`);
  return text;
}

/** Everything the seed loads: realistic enough to click through. */
export const STAFF = [
  {
    user_id: "amara",
    name: "Amara Okafor",
    email: "amara@example.com",
    role: "admin",
    skills: "operations",
  },
  {
    user_id: "ben",
    name: "Ben Hartley",
    email: "ben@example.com",
    role: "manager",
    skills: "scheduling, procurement",
  },
  {
    user_id: "chloe",
    name: "Chloe Martin",
    email: "chloe@example.com",
    role: "technician",
    skills: "HVAC, electrical",
  },
  {
    user_id: "dev",
    name: "Dev Patel",
    email: "dev@example.com",
    role: "technician",
    skills: "plumbing",
  },
  {
    user_id: "elena",
    name: "Elena Rossi",
    email: "elena@example.com",
    role: "technician",
    skills: "electrical",
  },
] as const;

export const PROJECTS = [
  {
    name: "Harbour Street boiler replacement",
    client: "Harbour Street Dental",
    site: "12 Harbour Street",
    status: "active",
  },
  {
    name: "Mill Lane office fit-out",
    client: "Northlight Studio",
    site: "4 Mill Lane",
    status: "active",
  },
  {
    name: "Quarterly HVAC service round",
    client: "Various",
    site: "Multiple sites",
    status: "planned",
  },
] as const;

export const INVENTORY = [
  { sku: "BLR-22", name: "Boiler flue kit 22mm", quantity: 3, reorder_level: 4, location: "Van 1" },
  {
    sku: "CBL-25",
    name: "Armoured cable 2.5mm (50m)",
    quantity: 12,
    reorder_level: 5,
    location: "Store",
  },
  {
    sku: "VLV-15",
    name: "Isolation valve 15mm",
    quantity: 40,
    reorder_level: 20,
    location: "Store",
  },
  { sku: "FLT-H1", name: "HVAC filter, H1 pack", quantity: 6, reorder_level: 6, location: "Van 2" },
] as const;

export const ASSETS = [
  {
    tag: "VAN-01",
    name: "Transit van 1",
    status: "available",
    holder: "",
    service_due: "2027-02-01",
  },
  {
    tag: "VAN-02",
    name: "Transit van 2",
    status: "checked_out",
    holder: "dev",
    service_due: "2027-03-15",
  },
  { tag: "DRL-07", name: "SDS drill", status: "in_repair", holder: "", service_due: "2026-12-01" },
  {
    tag: "LAD-03",
    name: "Extension ladder",
    status: "available",
    holder: "",
    service_due: "2027-06-01",
  },
] as const;

export interface TaskSeed {
  title: string;
  project_name: string;
  assignee: string;
  dueInDays: number;
  priority: "low" | "normal" | "high" | "urgent";
  estimate_hours: number;
  needs_approval: boolean;
}

export const TASKS: readonly TaskSeed[] = [
  {
    title: "Isolate and drain old boiler",
    project_name: "Harbour Street boiler replacement",
    assignee: "dev",
    dueInDays: 1,
    priority: "high",
    estimate_hours: 3,
    needs_approval: false,
  },
  {
    title: "Fit new boiler and flue",
    project_name: "Harbour Street boiler replacement",
    assignee: "dev",
    dueInDays: 2,
    priority: "urgent",
    estimate_hours: 6,
    needs_approval: true,
  },
  {
    title: "First-fix cabling, ground floor",
    project_name: "Mill Lane office fit-out",
    assignee: "chloe",
    dueInDays: -2,
    priority: "normal",
    estimate_hours: 8,
    needs_approval: false,
  },
  {
    title: "Install distribution board",
    project_name: "Mill Lane office fit-out",
    assignee: "elena",
    dueInDays: 4,
    priority: "high",
    estimate_hours: 5,
    needs_approval: true,
  },
  {
    title: "Replace filters, round 1",
    project_name: "Quarterly HVAC service round",
    assignee: "chloe",
    dueInDays: 7,
    priority: "low",
    estimate_hours: 4,
    needs_approval: false,
  },
  {
    title: "Order flue kits for next fit",
    project_name: "Harbour Street boiler replacement",
    assignee: "ben",
    dueInDays: -1,
    priority: "normal",
    estimate_hours: 1,
    needs_approval: false,
  },
];

export function dateOffset(from: Date, days: number): string {
  const d = new Date(from.getTime() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export const SHIFTS = [
  { crew: "crew-a", user_id: "chloe", dayOffset: 1, start: "07:00", end: "11:00" },
  { crew: "crew-a", user_id: "elena", dayOffset: 1, start: "11:00", end: "15:00" },
  { crew: "crew-b", user_id: "dev", dayOffset: 1, start: "07:00", end: "11:00" },
] as const;

export const WORKSPACE_PLAN = {
  plan: "workspace",
  price: "workspace-monthly",
  subject: "workspace-team-ops",
} as const;
