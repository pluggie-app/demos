import { z } from "zod";
import { parseEnv, type Config } from "./env.js";
import { send } from "./http.js";
import { MintedToken, McpAnswer, mcpText, requestsFor } from "./requests.js";
import type { Sender } from "./apply.js";

const Unknown = z.unknown();
const Id = z.object({ id: z.string() });
const Overview = z.looseObject({
  counts: z.object({
    open: z.number(),
    overdue: z.number(),
    pending: z.number(),
    low_stock: z.number(),
  }),
  tasks: z.array(z.looseObject({ id: z.string(), title: z.string(), state: z.string() })),
  approvals: z.array(
    z.looseObject({
      id: z.string(),
      summary: z.string(),
      state: z.string(),
      canDecide: z.boolean(),
    }),
  ),
});
const Digest = z.object({
  recipients: z.number(),
  counts: z.object({ open: z.number(), overdue: z.number(), pending: z.number() }),
});
const Inbox = z.looseObject({
  items: z.array(z.looseObject({ title: z.string().optional() })).optional(),
  data: z.array(z.looseObject({ title: z.string().optional() })).optional(),
});

export interface ProofReport {
  taskId: string;
  approvalId: string;
  finalState: string;
  digest: z.infer<typeof Digest>;
  inboxTitles: string[];
  auditRows: number;
  mcpProjectInfo: string;
}

async function eventually<T>(
  what: string,
  probe: () => Promise<T | undefined>,
  tries = 20,
): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = await probe();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** One task goes through sign-off, then the digest runs: the showcase flow, checked through the API. */
export async function proof(c: Config, sendFn: Sender): Promise<ProofReport> {
  const r = requestsFor(c.baseUrl, c.appId, c.environment);
  const minted = await sendFn(
    "mint proof token",
    r.manage.mintToken(c.token, "team-ops-proof"),
    MintedToken,
  );
  const token = minted.token;
  const api = <S extends z.ZodType>(
    as: string,
    action: string,
    params: Record<string, unknown>,
    schema: S,
  ) => sendFn(`${as}: ${action}`, r.invoke(token, "team-ops-api", { as, action, params }), schema);
  try {
    const stamp = new Date().toISOString().slice(11, 19);
    const { id: taskId } = await api(
      "ben",
      "tasks.create",
      {
        title: `Proof: replace pump ${stamp}`,
        assignee: "chloe",
        needs_approval: true,
        priority: "high",
      },
      Id,
    );
    await api("chloe", "tasks.move", { id: taskId, state: "in_progress" }, Unknown);
    await api("chloe", "tasks.move", { id: taskId, state: "review" }, Unknown);

    const approval = await eventually("the sign-off request", async () => {
      const o = await api("ben", "overview", {}, Overview);
      return o.approvals.find(
        (a) =>
          a.state === "pending" &&
          a.summary.includes(`Proof: replace pump ${stamp}`) &&
          a.canDecide,
      );
    });
    const refused = await sendFn(
      "technician decides (must be refused)",
      r.invoke(token, "team-ops-api", {
        as: "chloe",
        action: "approvals.decide",
        params: { id: approval.id, decision: "approved" },
      }),
      Unknown,
    ).then(
      () => false,
      () => true,
    );
    if (!refused) throw new Error("a technician was allowed to approve");

    await api(
      "ben",
      "approvals.decide",
      { id: approval.id, decision: "approved", note: "Looks right." },
      Unknown,
    );
    const finalState = await eventually("the task to close", async () => {
      const o = await api("ben", "overview", {}, Overview);
      const t = o.tasks.find((x) => x.id === taskId);
      return t?.state === "done" ? t.state : undefined;
    });

    const digest = await sendFn("daily digest", r.invoke(token, "team-ops-digest", {}), Digest);
    const inbox = await api("ben", "inbox", {}, Inbox);
    const inboxTitles = (inbox.items ?? inbox.data ?? []).map((m) => m.title ?? "").filter(Boolean);
    const audit = await api("ben", "audit.list", {}, z.array(Unknown));
    const info = mcpText(
      "mcp get_project_info",
      await sendFn("mcp get_project_info", r.mcp(token, "get_project_info", {}), McpAnswer),
    );
    const mcpProjectInfo = info.length > 120 ? `${info.slice(0, 120)}...` : info;
    return {
      taskId,
      approvalId: approval.id,
      finalState,
      digest,
      inboxTitles,
      auditRows: audit.length,
      mcpProjectInfo,
    };
  } finally {
    await sendFn(
      "revoke proof token",
      r.manage.revokeToken(c.token, minted.info.id),
      Unknown,
    ).catch(() => undefined);
  }
}

if (process.argv[1]?.endsWith("proof.ts")) {
  console.log(
    JSON.stringify(
      await proof(parseEnv(process.env), (step, req, schema) => send(step, req, schema)),
      null,
      2,
    ),
  );
}
