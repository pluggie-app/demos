import type { Config } from "./env.js";
import { buildRequest, type ApiRequest } from "./http.js";
import type { Services, Spec } from "./spec.js";

export interface Step {
  name: string;
  request: ApiRequest;
}

/** One service operation per resource the file declares, in dependency order. */
export function serviceSteps(cfg: Config, token: string, services: Services): Step[] {
  const svc = (path: string, body: unknown): ApiRequest =>
    buildRequest("POST", `${cfg.baseUrl}/api/v1/_svc${path}`, token, body);
  const steps: Step[] = [];
  for (const [name, index] of Object.entries(services.search.indexes)) {
    steps.push({
      name: `search index ${name}`,
      request: svc("/search/indexes", { name, ...index }),
    });
  }
  for (const [key, prompt] of Object.entries(services.ai.prompts)) {
    steps.push({ name: `ai prompt ${key}`, request: svc("/ai/prompts", { key, ...prompt }) });
  }
  for (const [key, template] of Object.entries(services.notify.templates)) {
    steps.push({
      name: `notify template ${key}`,
      request: svc("/notify/templates", { key, ...template }),
    });
  }
  for (const [key, resource] of Object.entries(services.scheduling.resources)) {
    steps.push({
      name: `scheduling resource ${key}`,
      request: svc("/scheduling/resources", { key, ...resource }),
    });
  }
  for (const [name, job] of Object.entries(services.jobs.jobs)) {
    steps.push({ name: `job ${name}`, request: svc("/jobs", { name, ...job }) });
  }
  return steps;
}
