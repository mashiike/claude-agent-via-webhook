import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { registerAfterResponseExtension, startTaskOutlivingResponse, withAfterResponse } from "./after-response.ts";
import { investigateAlert } from "./agent.ts";
import { writeIdentityTokenFile } from "./anthropic-identity-token.ts";
import { loadInitConfig } from "./config.ts";
import { postMessage } from "./slack.ts";
import { parseWebhook } from "./webhook.ts";
import type { AlertWebhook, ParsedWebhook } from "./webhook.ts";

const config = await loadInitConfig();
await registerAfterResponseExtension();

const FunctionUrlRequestSchema = z
  .object({
    rawPath: z.string(),
    headers: z.record(z.string(), z.string()),
    body: z.string().optional(),
    isBase64Encoded: z.boolean(),
    requestContext: z.object({ http: z.object({ method: z.string() }).loose() }).loose(),
  })
  .loose();

/** A Lambda Function URL response. */
export type FunctionUrlResponse = { statusCode: number; headers: Record<string, string>; body: string };

const WEBHOOK_PATH = "/webhook";

function reply(statusCode: number, body: string, headers: Record<string, string> = {}): FunctionUrlResponse {
  return { statusCode, headers: { "Content-Type": "text/plain; charset=utf-8", ...headers }, body };
}

function isAuthorized(authorization: string | undefined): boolean {
  const expected = Buffer.from(`Basic ${Buffer.from(`${config.webhookBasicUser}:${config.webhookBasicSecret}`).toString("base64")}`);
  const actual = Buffer.from(authorization ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function shouldInvestigate(payload: AlertWebhook): boolean {
  return payload.alert.isOpen && (payload.alert.status === "warning" || payload.alert.status === "critical");
}

async function investigateAndReport(payload: AlertWebhook): Promise<void> {
  const { alert } = payload;
  console.log(`[handler] investigating alert ${alert.id} (${alert.monitorName}, ${alert.status})`);
  try {
    await writeIdentityTokenFile();
    const result = await investigateAlert(config, payload);
    if (result.postedTs.length === 0) {
      throw new Error(`agent finished without posting a report: ${result.finalText}`);
    }
    console.log(`[handler] alert ${alert.id}: reported in ${result.postedTs.length} message(s)`);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error(`[handler] alert ${alert.id}: investigation failed: ${reason}`);
    try {
      await postMessage(config.slackBotToken, config.slackChannelId, `:warning: アラートの一次調査に失敗しました: ${alert.monitorName} ${alert.url}`);
    } catch (notifyError) {
      console.error(`[handler] alert ${alert.id}: failure notice could not be posted: ${notifyError instanceof Error ? notifyError.message : String(notifyError)}`);
    }
    throw e;
  }
}

async function handleRequest(event: unknown): Promise<FunctionUrlResponse> {
  const request = FunctionUrlRequestSchema.parse(event);
  if (request.requestContext.http.method !== "POST" || request.rawPath !== WEBHOOK_PATH) {
    return reply(404, "not found");
  }
  if (!isAuthorized(request.headers["authorization"])) {
    return reply(401, "unauthorized", { "WWW-Authenticate": 'Basic realm="claude-agent-via-webhook"' });
  }

  let parsed: ParsedWebhook;
  try {
    const body = request.isBase64Encoded ? Buffer.from(request.body ?? "", "base64").toString("utf8") : (request.body ?? "");
    parsed = parseWebhook(JSON.parse(body));
  } catch (e) {
    console.error(`[handler] bad webhook: ${e instanceof Error ? e.message : String(e)}`);
    return reply(400, "bad request");
  }

  switch (parsed.kind) {
    case "ignored":
      console.log(`[handler] ignore event=${parsed.event}`);
      return reply(200, "ignored");
    case "alert": {
      const payload = parsed.payload;
      if (!shouldInvestigate(payload)) {
        console.log(`[handler] skip alert ${payload.alert.id}: status=${payload.alert.status} isOpen=${payload.alert.isOpen}`);
        return reply(200, "skipped");
      }
      startTaskOutlivingResponse(`alert ${payload.alert.id}`, () => investigateAndReport(payload));
      return reply(200, "accepted");
    }
    default:
      return parsed satisfies never;
  }
}

/**
 * Lambda handler for the Function URL that Mackerel posts alert webhooks to. Checks basic auth, answers 200 right
 * away for an open warning/critical alert, and keeps investigating it after the response (see after-response.ts).
 *
 * @throws z.ZodError when `event` is not a Function URL (payload format 2.0) request.
 */
export const handler = withAfterResponse(handleRequest);
