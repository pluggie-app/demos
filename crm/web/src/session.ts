import { z } from "zod";
import { ROLES, type Role } from "./permissions";

const enc = new TextEncoder();
export const COOKIE = "hearth_session";

export interface Member {
  readonly email: string;
  readonly name: string;
  readonly role: Role;
}

const memberSchema = z.object({ email: z.string(), name: z.string(), role: z.enum(ROLES) });

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A cookie value that names a team member's email; the role is looked up on every request. */
export async function issue(secret: string, email: string): Promise<string> {
  const payload = btoa(email);
  return `${payload}.${await sign(secret, payload)}`;
}

/** The email a cookie value names, or null when it is missing or its signature does not match. */
export async function verify(secret: string, value: string | undefined): Promise<string | null> {
  if (!value) return null;
  const [payload, mac] = value.split(".");
  if (!payload || !mac) return null;
  const expected = await sign(secret, payload);
  if (expected.length !== mac.length) return null;
  let diff = 0;
  for (let i = 0; i < mac.length; i++) diff |= expected.charCodeAt(i) ^ mac.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    return atob(payload);
  } catch {
    return null;
  }
}

export function cookieOf(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

export const parseMember = (v: unknown): Member => memberSchema.parse(v);
