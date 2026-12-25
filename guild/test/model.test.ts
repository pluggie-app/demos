import { describe, expect, it } from "vitest";
import {
  addMessage,
  applyEvent,
  fromState,
  inChannel,
  lastOffset,
  seenBy,
  typingLabel,
  typingNow,
  unread,
} from "../web/model.js";
import type { GuildState, StoredMessage } from "../web/protocol.js";

const at = "2026-12-24T10:00:00.000Z";
const msg = (id: string, channel: StoredMessage["channel"], author: string, offset: number) => ({
  id,
  channel,
  author,
  text: `text ${id}`,
  at,
  offset,
});

const state: GuildState = {
  user: "ada",
  guild: { id: "g", room: "_room:g", announce: "announce:all" },
  channels: ["general", "random", "builders"],
  members: ["ada", "grace", "linus"],
  receipts: [
    { userId: "ada", offset: 1 },
    { userId: "grace", offset: 3 },
  ],
  messages: [
    msg("m3", "general", "grace", 3),
    msg("m1", "general", "grace", 1),
    msg("m2", "random", "linus", 2),
  ],
};

describe("model", () => {
  it("starts from the server state, in stream order", () => {
    const model = fromState(state);
    expect(model.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(model.receipts.get("grace")).toBe(3);
    expect(inChannel(model, "random").map((m) => m.id)).toEqual(["m2"]);
  });

  it("adds a message once, however many ways it arrives", () => {
    const model = fromState(state);
    expect(addMessage(model, msg("m4", "general", "linus", 4))).toBe(true);
    expect(addMessage(model, msg("m4", "general", "linus", 4))).toBe(false);
    expect(model.messages).toHaveLength(4);
  });

  it("applies a live message with its offset and clears that author's typing", () => {
    const model = fromState(state);
    applyEvent(model, { type: "typing", user: "linus" }, undefined, 1000);
    const live = {
      type: "message" as const,
      id: "m5",
      channel: "general" as const,
      author: "linus",
      text: "hi",
      at,
    };
    expect(applyEvent(model, live, 5, 2000)?.offset).toBe(5);
    expect(applyEvent(model, live, 5, 2000)).toBeNull();
    expect(typingNow(model, 2000)).toEqual([]);
    expect(() => applyEvent(model, { ...live, id: "m6" }, undefined, 2000)).toThrow(
      /without an offset/,
    );
  });

  it("shows typing for five seconds, never the user's own", () => {
    const model = fromState(state);
    applyEvent(model, { type: "typing", user: "grace" }, undefined, 1000);
    applyEvent(model, { type: "typing", user: "ada" }, undefined, 1000);
    expect(typingNow(model, 5999)).toEqual(["grace"]);
    expect(typingNow(model, 6000)).toEqual([]);
    expect(typingLabel([])).toBe("");
    expect(typingLabel(["grace"])).toBe("grace is typing...");
    expect(typingLabel(["grace", "linus"])).toBe("grace, linus are typing...");
  });

  it("keeps the highest read offset a member reported", () => {
    const model = fromState(state);
    applyEvent(model, { type: "read", user: "grace", offset: 2 }, undefined, 0);
    applyEvent(model, { type: "read", user: "linus", offset: 2 }, undefined, 0);
    expect(model.receipts.get("grace")).toBe(3);
    expect(model.receipts.get("linus")).toBe(2);
  });

  it("counts others' unread messages per channel and finds who has seen the newest", () => {
    const model = fromState(state);
    expect(unread(model, "general")).toBe(1);
    expect(unread(model, "random")).toBe(1);
    expect(unread(model, "builders")).toBe(0);
    expect(lastOffset(model, "general")).toBe(3);
    expect(lastOffset(model, "builders")).toBeNull();
    expect(seenBy(model, "general")).toEqual(["grace"]);
    expect(seenBy(model, "builders")).toEqual([]);
    model.receipts.delete("ada");
    expect(unread(model, "general")).toBe(2);
  });
});
