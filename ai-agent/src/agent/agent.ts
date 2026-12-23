import { extractAnswer } from "./answer.js";
import type { Backend, Conversation, StoredMessage } from "./backend.js";
import { classify } from "./intent.js";

export interface AgentReply {
  message: StoredMessage;
  /** The tool the agent ran for this turn, or an empty string for a plain KB answer. */
  tool: "" | "lookup_order" | "book_callback" | "open_ticket" | "handoff";
  sources: string[];
}

const FALLBACK =
  "I could not find that in our help articles. I can open a ticket, book a callback, or hand you to a person: just say which.";

/** One customer turn: store it, pick a tool or a KB answer, store and return the reply. */
export async function handleTurn(
  backend: Backend,
  conversation: Conversation,
  text: string,
  now: Date = new Date(),
): Promise<AgentReply> {
  if (conversation.status === "closed") throw new Error("this conversation is closed");
  await backend.addMessage({
    conversationId: conversation.id,
    role: "customer",
    body: text,
    sources: [],
    tool: "",
  });
  const reply = await decide(backend, conversation, text, now);
  const message = await backend.addMessage({
    conversationId: conversation.id,
    role: "bot",
    body: reply.body,
    sources: reply.sources,
    tool: reply.tool,
  });
  await backend.updateConversation(conversation.id, { lastMessage: text.slice(0, 200) });
  return { message, tool: reply.tool, sources: reply.sources };
}

interface Decision {
  body: string;
  tool: AgentReply["tool"];
  sources: string[];
}

async function decide(
  backend: Backend,
  c: Conversation,
  text: string,
  now: Date,
): Promise<Decision> {
  if (c.status === "handoff") {
    return {
      body: "A person has this conversation and will reply here soon.",
      tool: "",
      sources: [],
    };
  }
  const intent = classify(text, now);
  switch (intent.kind) {
    case "order": {
      const order = await backend.findOrder(intent.orderNo, c.customerEmail);
      if (!order) {
        return {
          body: `I could not find order ${intent.orderNo} for ${c.customerEmail}. Check the number in your confirmation email.`,
          tool: "lookup_order",
          sources: [],
        };
      }
      return {
        body: `Order ${order.orderNo} is ${order.status} (${order.items}, total ${order.total.toFixed(2)}). ${order.eta ? `Estimated arrival: ${order.eta}.` : ""}`.trim(),
        tool: "lookup_order",
        sources: [],
      };
    }
    case "order_missing":
      return {
        body: "Which order? Send the number from your confirmation email, like BX-1042.",
        tool: "",
        sources: [],
      };
    case "callback": {
      if (!intent.start)
        return {
          body: "When should we call? Say a time, like “tomorrow at 10:00”.",
          tool: "",
          sources: [],
        };
      const booked = await backend.bookCallback({
        email: c.customerEmail,
        start: intent.start,
        subject: `Callback for ${c.customerEmail}`,
        key: `${c.id}:${intent.start.toISOString()}`,
      });
      return {
        body: `Booked. We will call you at ${booked.start} (UTC). Booking ${booked.id}.`,
        tool: "book_callback",
        sources: [],
      };
    }
    case "ticket": {
      const ticket = await backend.createTicket({
        subject: intent.subject,
        body: text,
        customerEmail: c.customerEmail,
        conversationId: c.id,
      });
      await backend.notifyAgents("ticket-opened", { ticketId: ticket.id, subject: ticket.subject });
      return {
        body: `I opened ticket ${ticket.id}. Our team will reply by email.`,
        tool: "open_ticket",
        sources: [],
      };
    }
    case "handoff": {
      await backend.updateConversation(c.id, { status: "handoff" });
      await backend.notifyAgents("agent-handoff", {
        customer: c.customerEmail,
        reason: text.slice(0, 200),
      });
      return {
        body: "I have asked a person to join. They will reply here.",
        tool: "handoff",
        sources: [],
      };
    }
    case "question": {
      const passages = await backend.search(intent.query);
      const top = passages[0];
      if (!top) return { body: FALLBACK, tool: "", sources: [] };
      const extract = extractAnswer(intent.query, passages);
      const context = passages
        .slice(0, 3)
        .map((p) => `## ${p.title}\n${p.body}`)
        .join("\n\n");
      const completion = await backend.complete(intent.query, context);
      // The built-in fake model only echoes its prompt, so its text is never shown to a customer.
      const body = completion.provider === "fake" ? extract : completion.text;
      return { body, tool: "", sources: passages.slice(0, 3).map((p) => p.slug) };
    }
  }
}
