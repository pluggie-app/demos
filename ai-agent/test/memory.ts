import type { Passage } from "../src/agent/answer.js";
import { terms } from "../src/agent/answer.js";
import type {
  Backend,
  Completion,
  Conversation,
  Order,
  StoredMessage,
  Ticket,
} from "../src/agent/backend.js";

/** An in-memory Backend: the same contract as Pluggie, so the agent logic runs without a server. */
export class MemoryBackend implements Backend {
  articles: Passage[] = [];
  orders: Order[] = [];
  conversations = new Map<string, Conversation>();
  messages: StoredMessage[] = [];
  tickets: Ticket[] = [];
  bookings: Array<{ id: string; start: string; email: string }> = [];
  notifications: Array<{ template: string; variables: Record<string, string> }> = [];
  provider = "fake";
  private n = 0;
  private next = (prefix: string): string => `${prefix}-${++this.n}`;

  async search(query: string): Promise<Passage[]> {
    const want = new Set(terms(query));
    return this.articles
      .map((p) => ({
        ...p,
        score: terms(`${p.title} ${p.body}`).filter((w) => want.has(w)).length,
      }))
      .filter((p) => p.score > 0)
      .sort((a, b) => b.score - a.score);
  }
  async complete(question: string, context: string): Promise<Completion> {
    return {
      text: this.provider === "fake" ? `[fake-chat] ${question} ${context}` : `MODEL: ${question}`,
      provider: this.provider,
    };
  }
  async findOrder(orderNo: string, customerEmail: string): Promise<Order | null> {
    return (
      this.orders.find((o) => o.orderNo === orderNo && o.customerEmail === customerEmail) ?? null
    );
  }
  async bookCallback(input: {
    email: string;
    start: Date;
  }): Promise<{ id: string; start: string }> {
    const b = { id: this.next("booking"), start: input.start.toISOString(), email: input.email };
    this.bookings.push(b);
    return b;
  }
  async createTicket(input: {
    subject: string;
    customerEmail: string;
    conversationId: string;
  }): Promise<Ticket> {
    const t: Ticket = {
      id: this.next("ticket"),
      subject: input.subject,
      customerEmail: input.customerEmail,
      priority: "normal",
      status: "open",
      conversationId: input.conversationId,
    };
    this.tickets.push(t);
    return t;
  }
  async notifyAgents(
    template: "agent-handoff" | "ticket-opened",
    variables: Record<string, string>,
  ): Promise<void> {
    this.notifications.push({ template, variables });
  }
  async createConversation(customerEmail: string): Promise<Conversation> {
    const c: Conversation = {
      id: this.next("conv"),
      customerEmail,
      status: "open",
      assignedTo: "",
      lastMessage: "",
    };
    this.conversations.set(c.id, c);
    return c;
  }
  async getConversation(id: string): Promise<Conversation | null> {
    return this.conversations.get(id) ?? null;
  }
  async updateConversation(id: string, patch: Partial<Conversation>): Promise<void> {
    const c = this.conversations.get(id);
    if (!c) throw new Error(`no conversation ${id}`);
    Object.assign(c, patch);
  }
  async addMessage(input: Omit<StoredMessage, "id" | "createdAt">): Promise<StoredMessage> {
    const m: StoredMessage = {
      ...input,
      id: this.next("msg"),
      createdAt: "2026-12-23T00:00:00.000Z",
    };
    this.messages.push(m);
    return m;
  }
  async listMessages(conversationId: string): Promise<StoredMessage[]> {
    return this.messages.filter((m) => m.conversationId === conversationId);
  }
}

export const ARTICLES: Passage[] = [
  {
    slug: "returns-and-refunds",
    title: "Returns and refunds",
    category: "returns",
    score: 0,
    body: "You can return any unused item within 30 days of delivery. Refunds arrive five business days after we receive the parcel. Sale items can be exchanged but not refunded.",
  },
  {
    slug: "shipping-times-and-costs",
    title: "Shipping times and costs",
    category: "shipping",
    score: 0,
    body: "Standard shipping takes three to five business days and costs 4.90. Express shipping takes one to two business days and costs 9.90.",
  },
];
