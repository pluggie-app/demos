import { z } from "zod";
import { hmac } from "./hmac.ts";
import { parseRefusal, RestError } from "./rest.ts";

/**
 * Loomhaven keeps its own email cookie, but Subscriptions asks for a signed-in end user. The Worker
 * brokers one Pluggie Auth account per shopper, with a password only it can derive (GAPS.md).
 */

export interface Shopper {
  /** The Pluggie Auth user id: the subject Subscriptions knows this shopper by. */
  id: string;
  /** A short-lived access token, sent as X-User-Token. */
  token: string;
}

const signedIn = z.object({
  status: z.literal("signed_in"),
  accessToken: z.string(),
  expiresIn: z.number(),
  user: z.object({ id: z.string() }).loose(),
});
const other = z.object({ status: z.string() }).loose();
const answer = z.union([signedIn, other]);

const MISS_MS = 60_000;

export interface ShopperAuth {
  /** The shopper's account, or null when they never joined the Circle. Never creates one. */
  find(email: string): Promise<Shopper | null>;
  /** The shopper's account, created on first use. */
  ensure(email: string, name: string): Promise<Shopper>;
}

export function createShopperAuth(
  issuer: string,
  secret: string,
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
): ShopperAuth {
  const cache = new Map<string, { shopper: Shopper; until: number }>();
  // A shopper with no account is looked up on every cart and checkout, and Auth limits failed
  // sign-ins per IP, so a miss is remembered for a minute. `ensure` ignores it.
  const misses = new Map<string, number>();

  async function post(path: string, body: unknown): Promise<z.infer<typeof signedIn>> {
    const res = await fetchFn(`${issuer}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw parseRefusal(res.status, text);
    const parsed = answer.parse(JSON.parse(text));
    if (!("accessToken" in parsed))
      throw new Error(
        `Pluggie Auth answered ${parsed.status}: turn off requireEmailVerification and MFA for the brokered accounts`,
      );
    return signedIn.parse(parsed);
  }

  async function signIn(email: string): Promise<Shopper | null> {
    const hit = cache.get(email);
    if (hit && hit.until > now()) return hit.shopper;
    try {
      const s = await post("/sign-in", { email, password: await hmac(secret, `shopper:${email}`) });
      const shopper = { id: s.user.id, token: s.accessToken };
      // Refresh a minute early so a token is never used on its last second.
      cache.set(email, { shopper, until: now() + Math.max(0, s.expiresIn - 60) * 1000 });
      misses.delete(email);
      return shopper;
    } catch (err) {
      if (err instanceof RestError && err.code === "E_AUTH_INVALID_CREDENTIALS") {
        misses.set(email, now() + MISS_MS);
        return null;
      }
      throw err;
    }
  }

  return {
    async find(email) {
      if ((misses.get(email) ?? 0) > now()) return null;
      return signIn(email);
    },
    async ensure(email, name) {
      const found = await signIn(email);
      if (found) return found;
      try {
        await post("/sign-up", { email, name, password: await hmac(secret, `shopper:${email}`) });
      } catch (err) {
        if (err instanceof RestError && err.code === "E_AUTH_EMAIL_TAKEN")
          throw new Error(`${email} already has a Pluggie Auth account the Worker did not create`);
        throw err;
      }
      const created = await signIn(email);
      if (!created) throw new Error("sign-in failed right after sign-up");
      return created;
    },
  };
}
