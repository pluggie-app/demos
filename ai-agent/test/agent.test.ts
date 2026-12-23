import { beforeEach, describe, expect, it } from "vitest";
import { extractAnswer } from "../src/agent/answer.js";
import { handleTurn } from "../src/agent/agent.js";
import { ARTICLES, MemoryBackend } from "./memory.js";

const now = new Date("2026-12-23T12:00:00Z");
let backend: MemoryBackend;

beforeEach(() => {
  backend = new MemoryBackend();
  backend.articles = ARTICLES;
  backend.orders = [
    {
      orderNo: "BX-1042",
      customerEmail: "ada@example.com",
      status: "shipped",
      items: "Backpack",
      total: 84.5,
      eta: "2026-12-29",
    },
  ];
});

async function ask(text: string, email = "ada@example.com") {
  const c =
    backend.conversations.size > 0
      ? [...backend.conversations.values()][0]!
      : await backend.createConversation(email);
  return handleTurn(backend, c, text, now);
}

describe("extractAnswer", () => {
  it("picks the sentences that share words with the question", () => {
    expect(extractAnswer("how much is express shipping", ARTICLES)).toContain(
      "Express shipping takes one to two business days",
    );
  });
  it("falls back to the first sentence when nothing overlaps", () => {
    expect(extractAnswer("zzz", ARTICLES)).toBe(
      "You can return any unused item within 30 days of delivery.",
    );
  });
});

describe("handleTurn", () => {
  it("answers from the KB with sources, not from the model echo", async () => {
    const r = await ask("How many days do I have to return an item?");
    expect(r.tool).toBe("");
    expect(r.sources[0]).toBe("returns-and-refunds");
    expect(r.message.body).toContain("30 days");
    expect(r.message.body).not.toContain("fake-chat");
  });
  it("uses the model text when the provider is real", async () => {
    backend.provider = "anthropic";
    expect((await ask("How long is standard shipping?")).message.body).toMatch(/^MODEL:/);
  });
  it("admits when the KB has nothing", async () => {
    const r = await ask("quantum entanglement of spoons");
    expect(r.sources).toEqual([]);
    expect(r.message.body).toContain("could not find");
  });
  it("looks up an order for its owner only", async () => {
    expect((await ask("Where is order BX-1042?")).message.body).toContain("shipped");
    backend.conversations.clear();
    const other = await ask("Where is order BX-1042?", "grace@example.com");
    expect(other.message.body).toContain("could not find order BX-1042");
  });
  it("books a callback and refuses to guess a time", async () => {
    expect((await ask("call me back")).tool).toBe("");
    const r = await ask("call me back tomorrow at 10:00");
    expect(r.tool).toBe("book_callback");
    expect(backend.bookings).toEqual([
      { id: "booking-5", start: "2026-12-24T10:00:00.000Z", email: "ada@example.com" },
    ]);
  });
  it("opens a ticket and tells the agents", async () => {
    const r = await ask("Open a ticket: parcel arrived damaged");
    expect(r.tool).toBe("open_ticket");
    expect(backend.tickets).toHaveLength(1);
    expect(backend.notifications[0]?.template).toBe("ticket-opened");
  });
  it("hands off once, then stops answering", async () => {
    const r = await ask("I need a human");
    expect(r.tool).toBe("handoff");
    const c = [...backend.conversations.values()][0]!;
    expect(c.status).toBe("handoff");
    expect(backend.notifications[0]?.template).toBe("agent-handoff");
    expect((await ask("hello?")).message.body).toContain("A person has this conversation");
  });
  it("rejects a closed conversation", async () => {
    const c = await backend.createConversation("a@example.com");
    await backend.updateConversation(c.id, { status: "closed" });
    await expect(handleTurn(backend, { ...c, status: "closed" }, "hi", now)).rejects.toThrow(
      "closed",
    );
  });
  it("stores both sides of the turn", async () => {
    await ask("How long is standard shipping?");
    expect(backend.messages.map((m) => m.role)).toEqual(["customer", "bot"]);
  });
});
