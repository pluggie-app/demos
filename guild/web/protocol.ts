import { z } from "zod";

/** What the browser and the server both parse: the guild's channels and everything on the wire. */
export const CHANNEL_NAMES = ["general", "random", "builders"] as const;
export const channelSchema = z.enum(CHANNEL_NAMES);
export type Channel = z.infer<typeof channelSchema>;

export const userSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/);

const messageBody = z.object({
  id: z.string().min(1),
  channel: channelSchema,
  author: userSchema,
  text: z.string().min(1).max(2000),
  at: z.iso.datetime(),
});

/** One message as the guild room carries it. */
export const messageSchema = messageBody.extend({ type: z.literal("message") });
export type Message = z.infer<typeof messageSchema>;

/** A stored message knows its position in the room's stream, which read receipts also use. */
export const storedMessageSchema = messageBody.extend({ offset: z.number().int().min(0) });
export type StoredMessage = z.infer<typeof storedMessageSchema>;

/** What the room publishes: messages from the app, typing and read events from `rooms.*`. */
export const roomEventSchema = z.discriminatedUnion("type", [
  messageSchema,
  z.object({ type: z.literal("typing"), user: userSchema }),
  z.object({ type: z.literal("read"), user: userSchema, offset: z.number().int().min(0) }),
]);
export type RoomEvent = z.infer<typeof roomEventSchema>;

export const announceSchema = z.object({
  type: z.literal("announce"),
  author: userSchema,
  text: z.string().min(1).max(500),
  at: z.iso.datetime(),
});
export type Announce = z.infer<typeof announceSchema>;

export const receiptSchema = z.object({ userId: userSchema, offset: z.number().int().min(0) });
export type Receipt = z.infer<typeof receiptSchema>;

export const stateSchema = z.object({
  user: userSchema,
  guild: z.object({ id: z.string(), room: z.string(), announce: z.string() }),
  channels: z.array(channelSchema),
  members: z.array(userSchema),
  receipts: z.array(receiptSchema),
  messages: z.array(storedMessageSchema),
});
export type GuildState = z.infer<typeof stateSchema>;

export const loginBodySchema = z.object({ name: userSchema });
export const sendBodySchema = z.object({
  channel: channelSchema,
  text: z.string().trim().min(1).max(2000),
});
export const readBodySchema = z.object({ offset: z.number().int().min(0) });
export const announceBodySchema = z.object({ text: z.string().trim().min(1).max(500) });
