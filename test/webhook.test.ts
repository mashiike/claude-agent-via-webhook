import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWebhook } from "../src/webhook.ts";

const openAlert = {
  event: "alert",
  orgName: "example",
  alert: {
    id: "4xxxxxxxx",
    url: "https://mackerel.io/orgs/example/alerts/4xxxxxxxx",
    status: "critical",
    isOpen: true,
    monitorName: "error rate is high",
    openedAt: 1764644000,
    trigger: "monitor",
  },
};

test("an alert event is parsed and keeps the fields the schema does not name", () => {
  const parsed = parseWebhook(openAlert);
  assert.equal(parsed.kind, "alert");
  if (parsed.kind === "alert") {
    assert.equal(parsed.payload.alert.status, "critical");
    assert.equal(parsed.payload.alert["trigger"], "monitor");
    assert.equal(parsed.payload["orgName"], "example");
  }
});

test("events other than alert are ignored", () => {
  assert.deepEqual(parseWebhook({ event: "sample", message: "test" }), { kind: "ignored", event: "sample" });
});

test("an alert event with an unexpected shape is rejected", () => {
  assert.throws(() => parseWebhook({ ...openAlert, alert: { ...openAlert.alert, url: "http://mackerel.io/x" } }));
  assert.throws(() => parseWebhook({ ...openAlert, alert: { ...openAlert.alert, status: "fatal" } }));
  assert.throws(() => parseWebhook({ ...openAlert, alert: { ...openAlert.alert, openedAt: 1e20 + 0.5 } }));
});
