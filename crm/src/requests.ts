import type { Config } from "./env.js";
import { buildRequest, buildToolCall, type ApiRequest } from "./http.js";
import {
  BOOKING_RESOURCE,
  DIGEST_JOB,
  DIGEST_TEMPLATE,
  REMINDER_TEMPLATE,
  digestTemplate,
  openingHours,
  reminderTemplate,
} from "./model.js";

const envPath = (cfg: Config) =>
  `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;

/** Management API calls (personal token). Pure: a test checks the URLs and bodies. */
export function manageRequests(cfg: Config) {
  const base = envPath(cfg);
  const mgmt = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) =>
    buildRequest(method, `${base}${path}`, cfg.token, body);
  return {
    environment: () => mgmt("GET", ""),
    featureOn: (feature: string) => mgmt("PUT", `/features/${feature}`, {}),
    exportConfig: () => mgmt("GET", "/config"),
    planConfig: (document: unknown) => mgmt("POST", "/config/plan", { document }),
    applyConfig: (document: unknown, planHash: string) =>
      mgmt("POST", "/config/apply", { document, planHash, confirm: false }),
    mintToken: () => mgmt("POST", "/tokens", { label: "crm-apply", scope: "mcp" }),
    revokeToken: (id: string) => mgmt("DELETE", `/tokens/${encodeURIComponent(id)}`),
  };
}

/** Tool calls and gateway calls (environment token, minted for the run and revoked after). */
export function envRequests(cfg: Config, token: string) {
  const tool = (name: string, args: unknown): ApiRequest =>
    buildToolCall(cfg.baseUrl, token, name, args);
  const gateway = (method: "GET" | "POST" | "PATCH", path: string, body?: unknown) =>
    buildRequest(method, `${cfg.baseUrl}/api/v1${path}`, token, body);
  return {
    tool,
    enablePlugin: (id: string) => tool("enable_plugin", { id }),
    setVariable: (name: string, value: string) => tool("set_variable", { name, value }),
    setSecret: (name: string, value: string) => tool("set_secret", { name, value }),
    listForms: () => tool("list_forms", {}),
    saveForm: (
      id: string | null,
      name: string,
      slug: string,
      definition: unknown,
      settings: unknown,
    ) => tool("save_form", { ...(id === null ? { slug } : { id }), name, definition, settings }),
    setFormLive: (id: string) => tool("set_form_status", { id, status: "live" }),
    linkLeadForm: (formId: string) =>
      tool("save_crm_form", {
        formId,
        nameField: "name",
        emailField: "email",
        phoneField: "phone",
        companyField: "company",
        messageField: "message",
        createDeal: true,
      }),
    saveBookingResource: () =>
      tool("save_booking_resource", {
        key: BOOKING_RESOURCE,
        name: "Sales call",
        timeZone: "Europe/London",
        slotMinutes: 30,
        openingHours,
        active: true,
      }),
    setReminders: () =>
      gateway("PATCH", `/_svc/scheduling/resources/${BOOKING_RESOURCE}`, {
        reminderTemplate: REMINDER_TEMPLATE,
        reminderMinutes: 60,
      }),
    linkBookingForm: (formId: string) =>
      tool("save_booking_form", {
        formId,
        resource: BOOKING_RESOURCE,
        startField: "start",
        nameField: "name",
        emailField: "email",
        phoneField: "phone",
      }),
    listTemplates: () => tool("notify_templates_list", {}),
    createTemplate: (which: "reminder" | "digest") =>
      tool("notify_templates_create", which === "reminder" ? reminderTemplate : digestTemplate),
    updateTemplate: (which: "reminder" | "digest") =>
      tool("notify_templates_update", {
        key: which === "reminder" ? REMINDER_TEMPLATE : DIGEST_TEMPLATE,
        spec: which === "reminder" ? reminderTemplate : digestTemplate,
      }),
    listJobs: () => tool("jobs_list", {}),
    createJob: (workerUrl: string, cronSecret: string) =>
      tool("jobs_create", digestJobSpec(workerUrl, cronSecret)),
    updateJob: (workerUrl: string, cronSecret: string) =>
      tool("jobs_update", { name: DIGEST_JOB, spec: digestJobSpec(workerUrl, cronSecret) }),
  };
}

/** Weekday mornings the job tells the web app to notify the owners of due follow-ups. */
export function digestJobSpec(workerUrl: string, cronSecret: string) {
  return {
    name: DIGEST_JOB,
    description: "Weekday 08:00: notify the owners of follow-ups that are due.",
    triggers: [{ kind: "cron", cron: "0 8 * * 1-5", timezone: "Europe/London", input: {} }],
    action: {
      kind: "webhook",
      url: `${workerUrl}/hooks/followups`,
      method: "POST",
      headers: { "x-cron-secret": cronSecret },
      body: {},
    },
  } as const;
}
