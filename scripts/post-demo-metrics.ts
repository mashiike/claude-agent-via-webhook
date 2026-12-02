import { parseArgs } from "node:util";

const SERVICE_NAME = "claude-agent-via-webhook-demo";
const MINUTES_OF_HISTORY = 20;
const MINUTES_OF_INCIDENT = 3;

type MetricValue = { name: string; time: number; value: number };

function demoMetrics(nowSec: number, recover: boolean): MetricValue[] {
  const values: MetricValue[] = [];
  for (let minutesAgo = MINUTES_OF_HISTORY; minutesAgo >= 0; minutesAgo--) {
    const time = nowSec - minutesAgo * 60;
    const incident = !recover && minutesAgo < MINUTES_OF_INCIDENT;
    const jitter = (minutesAgo % 3) * 0.1;
    values.push(
      { name: "demo.requests.count", time, value: 1200 + minutesAgo * 3 },
      { name: "demo.error_rate.percent", time, value: incident ? 14 + jitter : 0.4 + jitter },
      { name: "demo.latency.p95", time, value: incident ? 2800 + minutesAgo * 50 : 180 + minutesAgo },
    );
  }
  return values;
}

const { values: args } = parseArgs({ options: { recover: { type: "boolean", default: false } } });
const apiKey = process.env.MACKEREL_APIKEY;
if (!apiKey) {
  throw new Error("environment variable MACKEREL_APIKEY (a key with write permission) is required");
}

const response = await fetch(`https://api.mackerelio.com/api/v0/services/${SERVICE_NAME}/tsdb`, {
  method: "POST",
  headers: { "X-Api-Key": apiKey, "Content-Type": "application/json" },
  body: JSON.stringify(demoMetrics(Math.floor(Date.now() / 1000), args.recover)),
});
if (!response.ok) {
  throw new Error(`posting service metrics failed: HTTP ${response.status} ${await response.text()}`);
}
console.log(
  args.recover
    ? `posted recovered metrics to ${SERVICE_NAME}`
    : `posted metrics with an error-rate spike to ${SERVICE_NAME}; the monitor should alert within a minute or two`,
);
