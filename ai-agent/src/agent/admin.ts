import { z } from "zod";
import type { Backend, Conversation, Ticket } from "./backend.js";
import type { Gateway } from "./gateway.js";
import { toTicket } from "./pluggie.js";

const articleData = z.object({
  slug: z.string(),
  title: z.string(),
  body: z.string(),
  category: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  source_file: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
});
export type Article = z.infer<typeof articleData>;

const rows = <T extends z.ZodType>(data: T) =>
  z.object({
    entries: z.array(z.object({ id: z.string(), data })),
    hasMore: z.boolean().default(false),
  });
const groups = z.object({
  groups: z.array(
    z.object({
      key: z.union([z.string(), z.null()]),
      results: z.array(z.object({ value: z.number() })),
    }),
  ),
});
const countSchema = z.object({ count: z.number() });
const inboxSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      body: z.string().default(""),
      read: z.boolean().default(false),
      createdAt: z.string().default(""),
    }),
  ),
  unread: z.number().default(0),
});
const conversationRow = z.object({
  customer_email: z.string(),
  status: z.enum(["open", "handoff", "closed"]).default("open"),
  assigned_to: z.string().default(""),
  last_message: z.string().default(""),
});
const ticketRow = z.object({
  subject: z.string(),
  body: z.string().default(""),
  customer_email: z.string(),
  priority: z.string().default("normal"),
  status: z.string().default("open"),
  conversation_id: z.string().default(""),
  at: z.string().default(""),
});

export interface Stats {
  conversations: Record<string, number>;
  tickets: Record<string, number>;
  tools: Record<string, number>;
  messages: Record<string, number>;
  articles: number;
  /** Share of conversations that did not need a person. */
  selfServeRate: number;
}

const asRecord = (g: z.infer<typeof groups>): Record<string, number> =>
  Object.fromEntries(g.groups.map((x) => [x.key ?? "none", x.results[0]?.value ?? 0]));

export class AdminOps {
  constructor(
    private readonly gw: Gateway,
    private readonly backend: Backend,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private group(collection: string, groupBy: string): Promise<Record<string, number>> {
    return this.gw
      .tool(
        `${collection}.by-${groupBy}`,
        "aggregate_entries",
        { collection, aggregates: [{ fn: "count" }], groupBy },
        groups,
      )
      .then(asRecord);
  }

  async stats(): Promise<Stats> {
    const [conversations, tickets, tools, messages, articles] = await Promise.all([
      this.group("conversations", "status"),
      this.group("tickets", "status"),
      this.group("messages", "tool"),
      this.group("messages", "role"),
      this.gw.tool("articles.count", "count_entries", { collection: "articles" }, countSchema),
    ]);
    const total = Object.values(conversations).reduce((a, b) => a + b, 0);
    const handoff = conversations.handoff ?? 0;
    return {
      conversations,
      tickets,
      tools,
      messages,
      articles: articles.count,
      selfServeRate: total === 0 ? 0 : (total - handoff) / total,
    };
  }

  async conversations(): Promise<Array<Conversation & { at: string }>> {
    const res = await this.gw.tool(
      "conversations.list",
      "query_entries",
      { collection: "conversations", limit: 50, orderBy: { field: "at", dir: "desc" } },
      rows(conversationRow.extend({ at: z.string().default("") })),
    );
    return res.entries.map((e) => ({
      id: e.id,
      customerEmail: e.data.customer_email,
      status: e.data.status,
      assignedTo: e.data.assigned_to,
      lastMessage: e.data.last_message,
      at: e.data.at,
    }));
  }

  async tickets(): Promise<Ticket[]> {
    const res = await this.gw.tool(
      "tickets.list",
      "query_entries",
      { collection: "tickets", limit: 50, orderBy: { field: "at", dir: "desc" } },
      rows(ticketRow),
    );
    return res.entries.map(toTicket);
  }

  async inbox(): Promise<z.infer<typeof inboxSchema>> {
    return this.gw.svc(
      "notify.inbox",
      "GET",
      "/notify/inbox/support-agents",
      undefined,
      inboxSchema,
    );
  }

  /** A person answers: the conversation is theirs from now on. */
  async agentReply(conversationId: string, agent: string, text: string): Promise<void> {
    const c = await this.backend.getConversation(conversationId);
    if (!c) throw new Error(`conversation ${conversationId} not found`);
    await this.backend.addMessage({
      conversationId,
      role: "agent",
      body: text,
      sources: [],
      tool: "",
    });
    await this.backend.updateConversation(conversationId, {
      status: "handoff",
      assignedTo: agent,
      lastMessage: text.slice(0, 200),
    });
  }

  /** Stores the article, then puts it in the search index so the next question can find it. */
  async addArticle(article: Article): Promise<{ id: string }> {
    const body = { collection: "articles", data: article };
    const existing = await this.gw.tool(
      "articles.find",
      "query_entries",
      {
        collection: "articles",
        limit: 1,
        where: [{ field: "slug", op: "eq", value: article.slug }],
      },
      rows(articleData),
    );
    const id = existing.entries[0]?.id;
    const saved = id
      ? await this.gw.tool(
          "articles.update",
          "update_entry",
          { ...body, id },
          z.object({ id: z.string() }),
        )
      : await this.gw.tool("articles.create", "create_entry", body, z.object({ id: z.string() }));
    await this.putDocuments([article]);
    return { id: saved.id };
  }

  private async putDocuments(articles: readonly Article[]): Promise<void> {
    for (let i = 0; i < articles.length; i += 100) {
      const documents = articles.slice(i, i + 100).map((a) => ({
        id: a.slug,
        data: { slug: a.slug, title: a.title, body: a.body, category: a.category },
      }));
      await this.gw.svc(
        "search.documents.put",
        "POST",
        "/search/indexes/kb/documents",
        { documents },
        z.object({ written: z.number() }),
      );
    }
  }

  /** Rebuilds the whole KB index from the articles collection; safe to run any time. */
  async reindex(): Promise<{ indexed: number; at: string }> {
    const all: Article[] = [];
    for (let offset = 0; ; offset += 100) {
      const res = await this.gw.tool(
        "articles.page",
        "query_entries",
        { collection: "articles", limit: 100, offset },
        rows(articleData),
      );
      all.push(...res.entries.map((e) => e.data));
      if (!res.hasMore) break;
    }
    await this.putDocuments(all);
    return { indexed: all.length, at: this.clock().toISOString() };
  }
}
