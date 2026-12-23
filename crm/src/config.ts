import { parse } from "yaml";
import { z } from "zod";

const documentSchema = z.object({
  version: z.literal(1),
  content: z.object({
    version: z.literal(1),
    collections: z.record(z.string(), z.record(z.string(), z.unknown())),
  }),
});
export type ConfigDocument = z.infer<typeof documentSchema> & Record<string, unknown>;

/** Reads pluggie.yaml; anything the file does not declare is a mistake, so a bad shape throws. */
export function parseConfigFile(text: string): ConfigDocument {
  const parsed = documentSchema.safeParse(parse(text));
  if (!parsed.success)
    throw new Error(`pluggie.yaml is not a valid config: ${parsed.error.message}`);
  return parsed.data;
}

/**
 * The live export with this file's collections laid over it. Config apply removes what the file
 * does not name, and the CRM, Forms and Bookings plugins own collections the file does not list,
 * so the file is merged into the export instead of replacing it (GAPS.md, gap 1).
 */
export function overlay(exported: unknown, file: ConfigDocument): ConfigDocument {
  const base = documentSchema.parse(exported);
  return {
    ...base,
    content: {
      ...base.content,
      collections: { ...base.content.collections, ...file.content.collections },
    },
  };
}

const planSchema = z.object({
  changes: z.array(
    z.object({ kind: z.string(), key: z.string(), op: z.string(), destructive: z.boolean() }),
  ),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  identical: z.boolean(),
  requiresConfirmation: z.boolean(),
});
export type Plan = z.infer<typeof planSchema>;

export const parsePlan = (raw: unknown): Plan => planSchema.parse(raw);

/** A plan this script may apply: it creates or updates, and never removes or destroys anything. */
export function assertSafePlan(plan: Plan): void {
  const bad = plan.changes.filter((c) => c.op === "delete" || c.destructive);
  if (bad.length > 0) {
    const list = bad.map((c) => `${c.op} ${c.kind} ${c.key}`).join(", ");
    throw new Error(`config plan would remove or destroy data, not applying: ${list}`);
  }
}
