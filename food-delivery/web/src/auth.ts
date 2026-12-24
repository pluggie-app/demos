import { z } from "zod";
import { PluggieConfigError, PluggieError, unwrap, type Pluggie } from "./pluggie";

/**
 * Burrow's customers sign in through Pluggie Auth. The browser's sign-in steps are relayed to
 * Auth's public routes; every later call carries the user's token, which the gateway verifies.
 */

export const AUTH_STEPS = ["sign-up", "sign-in", "mfa", "refresh", "sign-out"] as const;
export type AuthStep = (typeof AUTH_STEPS)[number];

/** Auth's route for each step; a second-step code goes to sign-in/mfa. */
const AUTH_PATHS: Record<AuthStep, string> = {
  "sign-up": "sign-up",
  "sign-in": "sign-in",
  mfa: "sign-in/mfa",
  refresh: "refresh",
  "sign-out": "sign-out",
};

export const isAuthStep = (step: string | undefined): step is AuthStep =>
  AUTH_STEPS.some((s) => s === step);

const environmentId = z.uuid();

/** The environment's Pluggie Auth issuer, behind the gateway's public path. */
export function authIssuer(baseUrl: string, env: Record<string, unknown>): string {
  const id = environmentId.safeParse(env.PLUGGIE_ENVIRONMENT_ID);
  if (!id.success) {
    throw new PluggieConfigError(
      "PLUGGIE_ENVIRONMENT_ID is not set: the id of the environment whose users sign in",
    );
  }
  return `${new URL(baseUrl).origin}/api/v1/_svc/auth/id/${id.data}`;
}

/** One sign-in step, answered as Pluggie Auth answered it: tokens, or a refusal with its code. */
export async function relayAuth(
  issuer: string,
  step: AuthStep,
  request: Request,
  fetcher: (request: Request) => Promise<Response> = fetch,
): Promise<Response> {
  const answer = await fetcher(
    new Request(`${issuer}/${AUTH_PATHS[step]}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: await request.text(),
    }),
  );
  const type = answer.headers.get("content-type");
  return new Response(answer.body, {
    status: answer.status,
    headers: type ? { "content-type": type } : {},
  });
}

const customerSchema = z.object({ id: z.string().min(1), email: z.string().nullable() });
export type Customer = z.infer<typeof customerSchema>;

/** The signed-in customer, as the gateway verified their token; refused without one. */
export async function signedIn(pluggie: Pluggie, userToken: string | null): Promise<Customer> {
  if (!userToken) throw new PluggieError(401, "E_UNAUTHENTICATED", "Sign in first.", null);
  return customerSchema.parse(await unwrap(pluggie.auth.GET("/v1/me")));
}
