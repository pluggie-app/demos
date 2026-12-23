import { z } from "zod";

const verdict = z.object({ success: z.boolean() });

/** Cloudflare Turnstile server-side check; throws when the challenge was not passed. */
export async function verifyTurnstile(
  fetchFn: typeof fetch,
  secret: string,
  token: string,
  ip: string | null,
): Promise<void> {
  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set("remoteip", ip);
  const res = await fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: form,
  });
  if (!verdict.parse(await res.json()).success) throw new CaptchaError();
}

export class CaptchaError extends Error {
  override name = "CaptchaError";
  constructor() {
    super("the CAPTCHA was not passed");
  }
}
