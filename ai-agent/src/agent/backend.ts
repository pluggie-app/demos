import type { Passage } from "./answer.js";

export interface Order {
  orderNo: string;
  customerEmail: string;
  status: string;
  items: string;
  total: number;
  eta: string;
}

export type Role = "customer" | "bot" | "agent";
export type ConversationStatus = "open" | "handoff" | "closed";

export interface Conversation {
  id: string;
  customerEmail: string;
  status: ConversationStatus;
  assignedTo: string;
  lastMessage: string;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  role: Role;
  body: string;
  sources: string[];
  tool: string;
  createdAt: string;
}

export interface Ticket {
  id: string;
  subject: string;
  customerEmail: string;
  priority: string;
  status: string;
  conversationId: string;
}

export interface Completion {
  text: string;
  provider: string;
}

/** Everything the agent needs from Pluggie; one implementation talks HTTP, the tests use memory. */
export interface Backend {
  search(query: string): Promise<Passage[]>;
  complete(question: string, context: string): Promise<Completion>;
  findOrder(orderNo: string, customerEmail: string): Promise<Order | null>;
  bookCallback(input: {
    email: string;
    start: Date;
    subject: string;
    key: string;
  }): Promise<{ id: string; start: string }>;
  createTicket(input: {
    subject: string;
    body: string;
    customerEmail: string;
    conversationId: string;
  }): Promise<Ticket>;
  notifyAgents(
    template: "agent-handoff" | "ticket-opened",
    variables: Record<string, string>,
  ): Promise<void>;
  createConversation(customerEmail: string): Promise<Conversation>;
  getConversation(id: string): Promise<Conversation | null>;
  updateConversation(
    id: string,
    patch: Partial<Pick<Conversation, "status" | "assignedTo" | "lastMessage">>,
  ): Promise<void>;
  addMessage(input: Omit<StoredMessage, "id" | "createdAt">): Promise<StoredMessage>;
  listMessages(conversationId: string): Promise<StoredMessage[]>;
}
