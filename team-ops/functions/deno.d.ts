// The slice of the Deno runtime the functions use.
declare const Deno: { env: { get(name: string): string | undefined } };
