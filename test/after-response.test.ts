import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { test } from "node:test";

type RecordedRequest = { path: string; headers: Record<string, string | string[] | undefined>; body: string };

async function startFakeExtensionsApi() {
  const requests: RecordedRequest[] = [];
  const pendingNext: ServerResponse[] = [];
  let nextArrived = Promise.withResolvers<void>();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      if (req.url?.endsWith("/extension/register")) {
        res.writeHead(200, { "Lambda-Extension-Identifier": "ext-1" });
        res.end("{}");
        return;
      }
      if (req.url?.endsWith("/extension/event/next")) {
        pendingNext.push(res);
        nextArrived.resolve();
        nextArrived = Promise.withResolvers<void>();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || address === null) {
    throw new Error("fake Extensions API is not listening on a TCP port");
  }
  return {
    address: `127.0.0.1:${address.port}`,
    requests,
    nextCount: () => requests.filter((r) => r.path.endsWith("/event/next")).length,
    waitForNext: () => nextArrived.promise,
    deliverInvoke: () => {
      const res = pendingNext.shift();
      if (res === undefined) {
        throw new Error("no event/next request is waiting");
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ eventType: "INVOKE" }));
    },
    shutdown: () => {
      for (const res of pendingNext.splice(0)) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ eventType: "SHUTDOWN" }));
      }
      server.close();
    },
  };
}

async function settleEventLoop(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("the extension asks for the next event only after the handler has returned and its tasks have settled", { timeout: 5000 }, async (t) => {
  const api = await startFakeExtensionsApi();
  t.after(() => api.shutdown());
  process.env.AWS_LAMBDA_RUNTIME_API = api.address;
  const { registerAfterResponseExtension, startTaskOutlivingResponse, withAfterResponse } = await import("../src/after-response.ts");

  const firstNext = api.waitForNext();
  await registerAfterResponseExtension();
  await firstNext;

  const register = api.requests[0];
  assert.equal(register?.headers["lambda-extension-name"], "after-response");
  assert.deepEqual(JSON.parse(register?.body ?? ""), { events: ["INVOKE"] });
  assert.equal(api.requests[1]?.headers["lambda-extension-identifier"], "ext-1");

  const handlerMayReturn = Promise.withResolvers<void>();
  const taskMayEnd = Promise.withResolvers<void>();
  const handler = withAfterResponse(async () => {
    await handlerMayReturn.promise;
    startTaskOutlivingResponse("slow task", () => taskMayEnd.promise);
    return "accepted";
  });

  api.deliverInvoke();
  const response = handler(undefined);
  await settleEventLoop();
  assert.equal(api.nextCount(), 1, "must not ask for the next event while the handler is still running");

  const secondNext = api.waitForNext();
  handlerMayReturn.resolve();
  assert.equal(await response, "accepted");
  await settleEventLoop();
  assert.equal(api.nextCount(), 1, "must not ask for the next event while a task started by the handler is pending");

  taskMayEnd.resolve();
  await secondNext;
  assert.equal(api.nextCount(), 2);

  const thirdNext = api.waitForNext();
  api.deliverInvoke();
  const throwingHandler = withAfterResponse(async () => {
    throw new Error("handler failed");
  });
  await assert.rejects(throwingHandler(undefined), /handler failed/);
  await thirdNext;
  assert.equal(api.nextCount(), 3, "a handler that throws must still release the invocation");
});
