import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { once } from "node:events";

assert.ok(process.getuid() !== 0);
assert.equal(existsSync(".git"), false);
assert.equal(existsSync(".env.local"), false);
assert.equal(process.env.SUPABASE_SECRET_KEY, undefined);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:54321");
assert.ok(Object.values(networkInterfaces()).flat().every(entry => entry.internal));
const server = createServer((_, reply) => reply.end("fixture")).listen(0, "127.0.0.1");
try {
  await once(server, "listening");
  const port = server.address().port;
  const reply = await fetch("http://127.0.0.1:" + port);
  assert.equal(await reply.text(), "fixture");
  // TEST-NET-1 cannot be a real provider. Require a kernel routing failure, not an HTTP error.
  await assert.rejects(fetch("http://192.0.2.1", { signal: AbortSignal.timeout(2000) }),
    error => error.cause?.code === "ENETUNREACH");
} finally {
  server.close();
}
console.log("Synthetic isolation passed");
