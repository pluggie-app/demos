import { parse } from "yaml";
import { z } from "zod";

const record = z.record(z.string(), z.unknown());

const searchIndex = z.strictObject({
  source: z.enum(["content", "media", "custom"]),
  fields: z.array(z.string()).min(1),
  display: z.array(z.string()).default([]),
  facets: z.array(z.string()).default([]),
  language: z.string().default("simple"),
});

const template = z.strictObject({
  category: z.string(),
  transactional: z.boolean().default(false),
  variables: z
    .record(z.string(), z.strictObject({ type: z.enum(["string", "number", "boolean"]) }))
    .default({}),
  content: record,
});

const prompt = z.strictObject({
  description: z.string().default(""),
  system: z.string().optional(),
  template: z.string().min(1),
  variables: z.array(z.string()).default([]),
});

const resource = z.strictObject({
  name: z.string(),
  timeZone: z.string(),
  slotMinutes: z.number().int(),
  openingHours: z.array(
    z.strictObject({ day: z.number().int(), start: z.string(), end: z.string() }),
  ),
});

const job = z.strictObject({
  description: z.string().default(""),
  triggers: z.array(record),
  action: record,
});

const services = z.strictObject({
  features: z.array(z.string()),
  search: z.strictObject({ indexes: z.record(z.string(), searchIndex) }),
  ai: z.strictObject({ prompts: z.record(z.string(), prompt) }),
  notify: z.strictObject({ templates: z.record(z.string(), template) }),
  scheduling: z.strictObject({ resources: z.record(z.string(), resource) }),
  jobs: z.strictObject({ jobs: z.record(z.string(), job) }),
});

const platformSchema = z.strictObject({
  version: z.literal(1),
  content: z.looseObject({ version: z.literal(1) }),
});
const servicesFile = z.strictObject({ services });

export type Services = z.infer<typeof services>;
export interface Spec {
  version: 1;
  content: z.infer<typeof platformSchema>["content"];
  services: Services;
}

function check<S extends z.ZodType>(
  name: string,
  schema: S,
  text: string,
  vars: Readonly<Record<string, string>>,
): z.infer<S> {
  const expanded = text.replace(/\$\{([A-Z_]+)\}/g, (_m, key: string) => {
    const value = vars[key];
    if (value === undefined) throw new Error(`${name} uses \${${key}} but it is not set`);
    return value;
  });
  const parsed = schema.safeParse(parse(expanded));
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`${name} is invalid:\n${lines.join("\n")}`);
  }
  return parsed.data;
}

/** Parses `pluggie.yaml` (the part config apply takes) and `services.yaml`; a typo stops the run before a request is sent. */
export function parseSpec(
  platformYaml: string,
  servicesYaml: string,
  vars: Readonly<Record<string, string>>,
): Spec {
  const platform = check("pluggie.yaml", platformSchema, platformYaml, vars);
  const { services: svc } = check("services.yaml", servicesFile, servicesYaml, vars);
  return { version: platform.version, content: platform.content, services: svc };
}
