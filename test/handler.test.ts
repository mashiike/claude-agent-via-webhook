import assert from "node:assert/strict";
import { test } from "node:test";

delete process.env.AWS_LAMBDA_RUNTIME_API;
process.env.MACKEREL_APIKEY = "test-mackerel";
process.env.SLACK_BOT_TOKEN = "xoxb-test";
process.env.SLACK_CHANNEL_ID = "C0TEST";
process.env.WEBHOOK_BASIC_USER = "mackerel";
process.env.WEBHOOK_BASIC_SECRET = "s3cret";
const { handler } = await import("../src/handler.ts");

const AUTH = `Basic ${Buffer.from("mackerel:s3cret").toString("base64")}`;

function functionUrlEvent(opts: { method?: string; path?: string; authorization?: string; body?: string; base64?: boolean }) {
  const headers: Record<string, string> = {};
  if (opts.authorization !== undefined) {
    headers["authorization"] = opts.authorization;
  }
  return {
    rawPath: opts.path ?? "/webhook",
    headers,
    body: opts.body,
    isBase64Encoded: opts.base64 ?? false,
    requestContext: { http: { method: opts.method ?? "POST" } },
  };
}

function alertBody(status: string, isOpen: boolean): string {
  return JSON.stringify({
    event: "alert",
    alert: { id: "a1", url: "https://mackerel.io/orgs/x/alerts/a1", status, isOpen, monitorName: "m", openedAt: 1764644000 },
  });
}

test("requests other than POST /webhook get 404", async () => {
  assert.equal((await handler(functionUrlEvent({ method: "GET", authorization: AUTH }))).statusCode, 404);
  assert.equal((await handler(functionUrlEvent({ path: "/", authorization: AUTH }))).statusCode, 404);
});

test("requests without the right basic auth get 401", async () => {
  assert.equal((await handler(functionUrlEvent({ body: "{}" }))).statusCode, 401);
  assert.equal((await handler(functionUrlEvent({ body: "{}", authorization: "Basic bWFja2VyZWw6bm9wZQ==" }))).statusCode, 401);
  assert.equal((await handler(functionUrlEvent({ body: "{}", authorization: `${AUTH}x` }))).statusCode, 401);
});

test("a body that is not a Mackerel webhook gets 400", async () => {
  assert.equal((await handler(functionUrlEvent({ authorization: AUTH, body: "not json" }))).statusCode, 400);
  assert.equal((await handler(functionUrlEvent({ authorization: AUTH, body: '{"event":"alert"}' }))).statusCode, 400);
});

test("a test notification is ignored and a closed or ok alert is skipped", async () => {
  const sample = await handler(functionUrlEvent({ authorization: AUTH, body: '{"event":"sample","message":"test"}' }));
  assert.deepEqual([sample.statusCode, sample.body], [200, "ignored"]);

  const closed = await handler(functionUrlEvent({ authorization: AUTH, body: alertBody("ok", false) }));
  assert.deepEqual([closed.statusCode, closed.body], [200, "skipped"]);

  const base64 = Buffer.from(alertBody("critical", false)).toString("base64");
  const decoded = await handler(functionUrlEvent({ authorization: AUTH, body: base64, base64: true }));
  assert.deepEqual([decoded.statusCode, decoded.body], [200, "skipped"]);
});
