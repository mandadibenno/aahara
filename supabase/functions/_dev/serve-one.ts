// Dev/test helper: runs one edge function locally on a given port (used to test behaviour with
// Gemini switched off via GEMINI_SIMULATE, without touching the live server's settings).
//   deno run -A --config deno.json _dev/serve-one.ts <function> <port>
const [name, port] = Deno.args;
const original = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: Deno.ServeHandler) => original({ port: Number(port), hostname: "127.0.0.1", onListen: () => console.log(`${name} listening on ${port}`) }, handler);
await import(`../${name}/index.ts`);
