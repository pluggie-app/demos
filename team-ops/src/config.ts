import { parse } from "yaml";
import { z } from "zod";

const Fields = z.record(z.string(), z.unknown());

const FunctionSpec = z.strictObject({
  source: z.string().min(1),
  public: z.boolean().default(false),
  timeoutMs: z.number().int().positive().optional(),
  memoryMb: z.number().int().positive().optional(),
});

const JobSpec = z.looseObject({
  description: z.string().optional(),
  triggers: z.array(z.record(z.string(), z.unknown())).min(1),
  action: z.record(z.string(), z.unknown()),
});

/** `pluggie.yaml`: spec 62's file format, one section per service. */
export const configSchema = z.strictObject({
  version: z.literal(1),
  services: z.record(z.string(), z.strictObject({})),
  content: z.looseObject({ version: z.literal(1), collections: Fields }),
  functions: z.record(z.string(), FunctionSpec),
  jobs: z.record(z.string(), JobSpec),
  notify: z.strictObject({ version: z.literal(1), templates: Fields }),
  scheduling: z.strictObject({ version: z.literal(1), resources: Fields }),
  subscriptions: z.strictObject({ version: z.literal(1), plans: Fields, prices: Fields }),
});

export type TeamOpsConfig = z.infer<typeof configSchema>;

export function parseConfig(yamlText: string): TeamOpsConfig {
  const parsed = configSchema.safeParse(parse(yamlText, { maxAliasCount: 100 }));
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`pluggie.yaml is invalid:\n${lines.join("\n")}`);
  }
  return parsed.data;
}

/** The part of the file the live config engine accepts today: spec 62's core and Content sections. */
export function coreDocument(c: TeamOpsConfig): { version: 1; content: TeamOpsConfig["content"] } {
  return { version: 1, content: c.content };
}
