import { Gateway, errorResponse, isRecord, json, str } from "./_lib.ts";
import type { Row } from "./_lib.ts";

function rows(v: unknown, name: string): Record<string, unknown>[] {
  if (!Array.isArray(v) || !v.every(isRecord)) throw new Error(`${name} must be a list of objects`);
  return v;
}

/** Inserts each record whose key is not stored yet; returns how many it added. */
async function loadAll(
  gw: Gateway,
  collection: string,
  key: string,
  data: Record<string, unknown>[],
): Promise<number> {
  const have = new Set((await gw.list(collection)).map((r) => String(r[key])));
  let added = 0;
  for (const d of data) {
    if (have.has(String(d[key]))) continue;
    await gw.create(collection, d);
    added += 1;
  }
  return added;
}

/**
 * Loads the demo's starting data. The collections are private, so only a function can write them:
 * the seed script deploys this one, calls it once and deletes it.
 */
export async function loadSeed(gw: Gateway, body: unknown): Promise<Record<string, number>> {
  if (!isRecord(body)) throw new Error("body must be an object");
  const added: Record<string, number> = {};
  added.staff = await loadAll(gw, "staff", "user_id", rows(body.staff, "staff"));
  added.projects = await loadAll(gw, "projects", "name", rows(body.projects, "projects"));
  added.inventory = await loadAll(gw, "inventory", "sku", rows(body.inventory, "inventory"));
  added.equipment = await loadAll(gw, "equipment", "tag", rows(body.equipment, "equipment"));
  const projects: Row[] = await gw.list("projects");
  const idOf = new Map(projects.map((p) => [String(p.name), p.id]));
  const tasks = rows(body.tasks, "tasks").map((t) => {
    const { project_name, ...rest } = t;
    return { ...rest, project: idOf.get(str(project_name, "project_name")) };
  });
  added.tasks = await loadAll(gw, "tasks", "title", tasks);
  return added;
}

export default {
  async fetch(req: Request): Promise<Response> {
    try {
      return json(200, await loadSeed(Gateway.fromDeno(), await req.json()));
    } catch (err) {
      return errorResponse(err);
    }
  },
};
