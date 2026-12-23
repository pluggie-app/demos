import { z } from "zod";
import { tool, type McpConfig } from "./mcp";
import { ROLES } from "./permissions";
import { parseMember, type Member } from "./session";

export const STAGES = ["new", "qualified", "proposal", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];

const dealSchema = z.object({
  id: z.string(),
  title: z.string(),
  stage: z.enum(STAGES),
  value: z
    .number()
    .nullable()
    .transform((v) => v ?? 0),
  contactId: z.string().nullable(),
  companyId: z.string().nullable(),
});
const contactSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  companyId: z.string().nullable(),
  lifecycle: z.string(),
});
const companySchema = z.object({ id: z.string(), name: z.string(), domain: z.string().nullable() });
const activitySchema = z.object({
  id: z.string(),
  kind: z.string(),
  text: z.string(),
  createdAt: z.string(),
});
const created = z.object({ id: z.string() });
const entry = <T extends z.ZodType>(data: T) => z.object({ id: z.string(), data });
const page = <T extends z.ZodType>(data: T) => z.object({ entries: z.array(entry(data)) });

const followupData = z.object({
  deal_id: z.string(),
  title: z.string(),
  due_at: z.string(),
  status: z.enum(["open", "done"]),
  owner_email: z.string(),
});
const attachmentData = z.object({
  deal_id: z.string(),
  media_id: z.string(),
  name: z.string(),
  content_type: z.string(),
});
const memberData = z.object({ email: z.string(), name: z.string(), role: z.enum(ROLES) });

export type Deal = z.infer<typeof dealSchema>;
export interface Followup {
  readonly id: string;
  readonly dealId: string;
  readonly title: string;
  readonly dueAt: string;
  readonly status: "open" | "done";
  readonly owner: string;
}

const toFollowup = (e: { id: string; data: z.infer<typeof followupData> }): Followup => ({
  id: e.id,
  dealId: e.data.deal_id,
  title: e.data.title,
  dueAt: e.data.due_at.slice(0, 10),
  status: e.data.status,
  owner: e.data.owner_email,
});

/** Every CRM read and write the web app makes, over Pluggie's MCP tools. */
export function crm(cfg: McpConfig) {
  const call = <S extends z.ZodType>(name: string, args: unknown, schema: S) =>
    tool(cfg, name, args, schema);
  return {
    async member(email: string): Promise<Member | null> {
      const r = await call(
        "query_entries",
        {
          collection: "team_members",
          where: [{ field: "email", op: "eq", value: email }],
          limit: 1,
        },
        page(memberData),
      );
      const found = r.entries[0];
      return found ? parseMember(found.data) : null;
    },
    async team(): Promise<{ id: string; member: Member }[]> {
      const r = await call(
        "query_entries",
        { collection: "team_members", limit: 100 },
        page(memberData),
      );
      return r.entries.map((e) => ({ id: e.id, member: parseMember(e.data) }));
    },
    async setRole(id: string, role: string): Promise<void> {
      await call(
        "update_entry",
        { collection: "team_members", id, data: { role: z.enum(ROLES).parse(role) } },
        z.unknown(),
      );
    },
    async deals(): Promise<Deal[]> {
      return (
        await call("list_crm_deals", { limit: 200 }, z.object({ deals: z.array(dealSchema) }))
      ).deals;
    },
    async saveDeal(input: {
      id?: string;
      title?: string;
      stage?: Stage;
      value?: number;
      contactId?: string;
      companyId?: string;
    }) {
      return call("save_crm_deal", input, created);
    },
    async deleteDeal(id: string): Promise<void> {
      await call("delete_crm_record", { kind: "deal", id }, z.unknown());
    },
    async contacts(search?: string) {
      return (
        await call(
          "list_crm_contacts",
          { limit: 200, ...(search ? { search } : {}) },
          z.object({ contacts: z.array(contactSchema) }),
        )
      ).contacts;
    },
    async saveContact(input: {
      name: string;
      email: string;
      phone?: string;
      companyId?: string;
      lifecycle?: string;
    }) {
      return call("save_crm_contact", input, created);
    },
    async companies() {
      return (
        await call(
          "list_crm_companies",
          { limit: 200 },
          z.object({ companies: z.array(companySchema) }),
        )
      ).companies;
    },
    async saveCompany(input: { name: string; domain?: string }) {
      return call("save_crm_company", input, created);
    },
    async activity(dealId: string) {
      return (
        await call(
          "list_crm_activity",
          { dealId, limit: 100 },
          z.object({ activity: z.array(activitySchema) }),
        )
      ).activity;
    },
    async note(
      target: { dealId?: string; contactId?: string },
      kind: "note" | "call" | "email" | "meeting",
      text: string,
    ): Promise<void> {
      await call("add_crm_note", { ...target, kind, text }, z.unknown());
    },
    async followups(filter: { dealId?: string; openOnly?: boolean }): Promise<Followup[]> {
      const where = [
        ...(filter.dealId ? [{ field: "deal_id", op: "eq", value: filter.dealId }] : []),
        ...(filter.openOnly ? [{ field: "status", op: "eq", value: "open" }] : []),
      ];
      const r = await call(
        "query_entries",
        { collection: "followups", where, limit: 200 },
        page(followupData),
      );
      return r.entries.map(toFollowup).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    },
    async addFollowup(input: {
      dealId: string;
      title: string;
      dueAt: string;
      owner: string;
    }): Promise<void> {
      await call(
        "create_entry",
        {
          collection: "followups",
          data: {
            deal_id: input.dealId,
            title: input.title,
            due_at: input.dueAt,
            status: "open",
            owner_email: input.owner,
          },
        },
        z.unknown(),
      );
    },
    async completeFollowup(id: string): Promise<void> {
      await call(
        "update_entry",
        { collection: "followups", id, data: { status: "done" } },
        z.unknown(),
      );
    },
    async attachments(dealId: string) {
      const r = await call(
        "query_entries",
        {
          collection: "attachments",
          where: [{ field: "deal_id", op: "eq", value: dealId }],
          limit: 100,
        },
        page(attachmentData),
      );
      return r.entries.map((e) => ({
        id: e.id,
        mediaId: e.data.media_id,
        name: e.data.name,
        contentType: e.data.content_type,
      }));
    },
    async attach(input: {
      dealId: string;
      filename: string;
      contentType: string;
      dataBase64: string;
      by: string;
    }): Promise<void> {
      const file = await call(
        "media_upload",
        {
          filename: input.filename,
          contentType: input.contentType,
          dataBase64: input.dataBase64,
          visibility: "private",
          tags: ["crm"],
        },
        created,
      );
      await call(
        "create_entry",
        {
          collection: "attachments",
          data: {
            deal_id: input.dealId,
            media_id: file.id,
            name: input.filename,
            content_type: input.contentType,
            uploaded_by: input.by,
          },
        },
        z.unknown(),
      );
    },
    async fileLink(mediaId: string): Promise<string> {
      return (await call("media_link", { id: mediaId }, z.object({ url: z.string() }))).url;
    },
    /** Deal count and value per stage, from Pluggie's aggregate query. */
    async pipelineReport(): Promise<{ stage: string; deals: number; value: number }[]> {
      const r = await call(
        "aggregate_entries",
        {
          collection: "pluggie_crm_deals",
          aggregates: [{ fn: "count" }, { fn: "sum", field: "value" }],
          groupBy: "stage",
        },
        z.object({
          groups: z.array(
            z.object({
              key: z.string(),
              results: z.array(z.object({ fn: z.string(), value: z.number().nullable() })),
            }),
          ),
        }),
      );
      return r.groups
        .map((g) => ({
          stage: g.key,
          deals: g.results.find((x) => x.fn === "count")?.value ?? 0,
          value: g.results.find((x) => x.fn === "sum")?.value ?? 0,
        }))
        .sort((a, b) => STAGES.indexOf(a.stage as Stage) - STAGES.indexOf(b.stage as Stage));
    },
    async openFollowupsByOwner(): Promise<{ owner: string; open: number }[]> {
      const r = await call(
        "aggregate_entries",
        {
          collection: "followups",
          aggregates: [{ fn: "count" }],
          groupBy: "owner_email",
          where: [{ field: "status", op: "eq", value: "open" }],
        },
        z.object({
          groups: z.array(
            z.object({
              key: z.string(),
              results: z.array(z.object({ value: z.number().nullable() })),
            }),
          ),
        }),
      );
      return r.groups.map((g) => ({ owner: g.key, open: g.results[0]?.value ?? 0 }));
    },
    async notifyFollowup(owner: string, deal: string, title: string, key: string): Promise<void> {
      await call(
        "notify_send",
        {
          template: "followup-due",
          to: { userId: owner },
          variables: { deal, title },
          idempotencyKey: key,
        },
        z.unknown(),
      );
    },
    async slots(resource: string, from: string, to: string) {
      const r = await call(
        "get_booking_availability",
        { resource, from, to },
        z.object({ slots: z.array(z.object({ start: z.string(), end: z.string() })) }),
      );
      return r.slots;
    },
  };
}
export type Crm = ReturnType<typeof crm>;
