import { z } from "zod";

const REQUEST_TIMEOUT_MS = 10_000;

const PostMessageResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), ts: z.string() }).loose(),
  z.object({ ok: z.literal(false), error: z.string() }).loose(),
]);

/**
 * Posts `text` (Slack mrkdwn) to `channel` with `chat.postMessage`, as the bot that owns `botToken`.
 * When `threadTs` is given, the message is posted as a reply in that thread.
 *
 * @returns The `ts` of the posted message, which identifies it (and its thread) within the channel.
 * @throws Error when the request fails or times out, or Slack answers `ok: false` (for example `not_in_channel`).
 */
export async function postMessage(botToken: string, channel: string, text: string, threadTs?: string): Promise<string> {
  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${botToken}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ channel, text, thread_ts: threadTs, unfurl_links: false, unfurl_media: false }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`chat.postMessage failed: HTTP ${response.status}`);
  }
  const result = PostMessageResponseSchema.parse(await response.json());
  if (!result.ok) {
    throw new Error(`chat.postMessage failed: ${result.error}`);
  }
  return result.ts;
}
