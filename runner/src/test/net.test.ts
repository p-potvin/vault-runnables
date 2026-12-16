import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
// app/src/net.ts, as built (dist/app/net.js): the runner's rootDir keeps the source out of this compile
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { networkCode, shouldRetry } = require("../../app/net") as {
  networkCode: (e: any) => string; shouldRetry: (method: string, e: any) => boolean;
};

const reset = { message: "fetch failed", cause: { code: "ECONNRESET" } };
const refused = { message: "fetch failed", cause: { code: "ECONNREFUSED" } };

test("a reset GET is tried again, a reset POST is not (it may have reached the runner)", () => {
  assert.equal(networkCode(reset), "ECONNRESET");
  assert.equal(shouldRetry("GET", reset), true);
  assert.equal(shouldRetry("POST", reset), false);
  assert.equal(shouldRetry("POST", refused), true, "a refused connection never reached the runner");
  assert.equal(shouldRetry("GET", new Error("400")), false, "an HTTP error is not a socket error");
});

test("fetch really reports a server-side reset as cause.code ECONNRESET", async () => {
  const server = createServer((req) => req.socket.destroy());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    await assert.rejects(fetch(`http://127.0.0.1:${port}/api/state`), (e: any) => {
      assert.equal(shouldRetry("GET", e), true, `code was ${networkCode(e)}`);
      return true;
    });
  } finally {
    server.close();
  }
});
