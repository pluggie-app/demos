import { describe, expect, it, vi } from "vitest";
import { authIssuer, isAuthStep, relayAuth, signedIn } from "../src/auth";
import { createPluggie, PluggieConfigError } from "../src/pluggie";

const ENV = "0b7f6a52-3c1e-4c5b-9a3e-2f1d6c8e9a10";
const ISSUER = `https://pluggi.test/api/v1/_svc/auth/id/${ENV}`;

describe("authIssuer", () => {
  it("is the environment's Auth behind the gateway", () => {
    expect(authIssuer("https://pluggi.test/", { PLUGGIE_ENVIRONMENT_ID: ENV })).toBe(ISSUER);
  });

  it("refuses without an environment id", () => {
    expect(() => authIssuer("https://pluggi.test", {})).toThrow(PluggieConfigError);
  });
});

describe("relayAuth", () => {
  it("posts the step's body to Auth and answers with Auth's own answer", async () => {
    const fetcher = vi.fn(async (r: Request) =>
      Response.json({ seen: r.url, body: await r.json() }, { status: 201 }),
    );
    const res = await relayAuth(
      ISSUER,
      "sign-in",
      new Request("http://burrow.test/api/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email: "a@b.test", password: "hunter22" }),
      }),
      fetcher,
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      seen: `${ISSUER}/sign-in`,
      body: { email: "a@b.test", password: "hunter22" },
    });
  });

  it("sends a second-step code to Auth's sign-in/mfa route", async () => {
    const fetcher = vi.fn(async (r: Request) => Response.json({ seen: r.url }));
    const res = await relayAuth(
      ISSUER,
      "mfa",
      new Request("http://burrow.test/api/auth/mfa", {
        method: "POST",
        body: JSON.stringify({ mfaToken: "t", code: "123456" }),
      }),
      fetcher,
    );
    expect(await res.json()).toEqual({ seen: `${ISSUER}/sign-in/mfa` });
  });

  it("only relays the sign-in steps", () => {
    expect(["sign-in", "sign-up", "mfa", "refresh", "sign-out"].every(isAuthStep)).toBe(true);
    expect(isAuthStep("authorize")).toBe(false);
    expect(isAuthStep(undefined)).toBe(false);
  });
});

describe("signedIn", () => {
  const pluggie = (fetcher: (r: Request) => Promise<Response>, userToken?: string) =>
    createPluggie({ baseUrl: "https://pluggi.test", token: "plg_x", userToken, fetch: fetcher });

  it("is the user the gateway verified", async () => {
    const fetcher = vi.fn(async (r: Request) => {
      expect(r.url).toBe("https://pluggi.test/api/v1/_svc/auth/v1/me");
      expect(r.headers.get("x-user-token")).toBe("jwt");
      return Response.json({ id: "u1", email: "a@b.test", emailVerified: false });
    });
    expect(await signedIn(pluggie(fetcher, "jwt"), "jwt")).toEqual({
      id: "u1",
      email: "a@b.test",
    });
  });

  it("refuses without a token, before any call", async () => {
    const fetcher = vi.fn();
    await expect(signedIn(pluggie(fetcher), null)).rejects.toMatchObject({
      status: 401,
      code: "E_UNAUTHENTICATED",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
