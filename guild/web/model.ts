import type { Channel, GuildState, RoomEvent, StoredMessage } from "./protocol.js";

/** Typing shows for 5 s after the last event (spec 85, 8.2). */
export const TYPING_MS = 5000;

export interface Model {
  user: string;
  channels: readonly Channel[];
  members: string[];
  messages: StoredMessage[];
  online: Set<string>;
  /** Each member's last read offset in the guild room. */
  receipts: Map<string, number>;
  /** Who is typing, and until when (epoch ms). */
  typing: Map<string, number>;
}

export function fromState(state: GuildState): Model {
  return {
    user: state.user,
    channels: state.channels,
    members: [...state.members],
    messages: [...state.messages].sort((a, b) => a.offset - b.offset),
    online: new Set(),
    receipts: new Map(state.receipts.map((r) => [r.userId, r.offset])),
    typing: new Map(),
  };
}

/** Adds a message once, in stream order: the live feed, history and a re-sync may all carry it. */
export function addMessage(model: Model, message: StoredMessage): boolean {
  if (model.messages.some((m) => m.id === message.id)) return false;
  model.messages.push(message);
  model.messages.sort((a, b) => a.offset - b.offset);
  return true;
}

/** Applies one room publication; returns the message it added, if any. */
export function applyEvent(
  model: Model,
  event: RoomEvent,
  offset: number | undefined,
  nowMs: number,
): StoredMessage | null {
  switch (event.type) {
    case "message": {
      if (offset === undefined) throw new Error("a room message arrived without an offset");
      const stored: StoredMessage = {
        id: event.id,
        channel: event.channel,
        author: event.author,
        text: event.text,
        at: event.at,
        offset,
      };
      model.typing.delete(event.author);
      return addMessage(model, stored) ? stored : null;
    }
    case "typing":
      model.typing.set(event.user, nowMs + TYPING_MS);
      return null;
    case "read":
      model.receipts.set(event.user, Math.max(model.receipts.get(event.user) ?? 0, event.offset));
      return null;
  }
}

export function inChannel(model: Model, channel: Channel): StoredMessage[] {
  return model.messages.filter((m) => m.channel === channel);
}

/** Others' messages past the user's read position. */
export function unread(model: Model, channel: Channel): number {
  const read = model.receipts.get(model.user) ?? -1;
  return inChannel(model, channel).filter((m) => m.author !== model.user && m.offset > read).length;
}

/** Highest offset in the channel, the position to report as read when it is open. */
export function lastOffset(model: Model, channel: Channel): number | null {
  const last = inChannel(model, channel).at(-1);
  return last === undefined ? null : last.offset;
}

/** Members whose read position has reached the channel's newest message. */
export function seenBy(model: Model, channel: Channel): string[] {
  const last = lastOffset(model, channel);
  if (last === null) return [];
  return model.members.filter((u) => u !== model.user && (model.receipts.get(u) ?? -1) >= last);
}

export function typingNow(model: Model, nowMs: number): string[] {
  return [...model.typing]
    .filter(([user, until]) => user !== model.user && until > nowMs)
    .map(([user]) => user);
}

export function typingLabel(users: readonly string[]): string {
  if (users.length === 0) return "";
  if (users.length === 1) return `${users[0]} is typing...`;
  return `${users.join(", ")} are typing...`;
}
