import { z } from "zod";
import { ApiError, send, type ApiRequest } from "./http.js";

const rpcSchema = z.object({
  result: z
    .object({
      content: z.array(z.object({ text: z.string() })).min(1),
      isError: z.boolean().optional(),
    })
    .optional(),
  error: z.object({ message: z.string() }).optional(),
});

/** Sends one MCP `tools/call` and parses the tool's JSON answer with `schema`. A tool refusal is an ApiError. */
export async function callTool<S extends z.ZodType>(
  step: string,
  req: ApiRequest,
  schema: S,
  fetchFn: typeof fetch = fetch,
): Promise<z.infer<S>> {
  const rpc = await send(step, req, rpcSchema, fetchFn);
  if (rpc.error) throw new ApiError(step, 400, rpc.error.message);
  const text = rpc.result?.content[0]?.text ?? "";
  if (rpc.result?.isError) {
    // Tool refusals read `Error [E_CODE]: message`; the code decides what the caller does next.
    throw new ApiError(
      step,
      /E_(NOT_FOUND)/.test(text) ? 404 : /E_CONFLICT/.test(text) ? 409 : 422,
      text.slice(0, 500),
    );
  }
  const parsed = schema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${step}: unexpected answer: ${parsed.error.message}`);
  return parsed.data;
}
