import { rename, writeFile } from "node:fs/promises";
import { GetWebIdentityTokenCommand, STSClient } from "@aws-sdk/client-sts";

const AUDIENCE = "https://api.anthropic.com";
const TOKEN_DURATION_SEC = 900;

/**
 * Writes an AWS-signed OIDC token for Claude Platform Workload Identity Federation (WIF) to the file named by
 * `ANTHROPIC_IDENTITY_TOKEN_FILE`, where Claude Code (started by the Agent SDK) reads it and exchanges it for a Claude
 * Platform access token. The token comes from AWS STS `GetWebIdentityToken` for the Lambda's own IAM role, so no
 * Anthropic API key exists anywhere. Call it right before each agent session: the token is valid for 15 minutes, which
 * outlasts the session's 12-minute limit.
 *
 * Does nothing when `ANTHROPIC_IDENTITY_TOKEN_FILE` is unset, which is the case for local runs authenticated by
 * `ANTHROPIC_API_KEY` or an `ant` profile.
 *
 * @throws Error when `ANTHROPIC_IDENTITY_TOKEN_FILE` is set without `ANTHROPIC_FEDERATION_RULE_ID`, or the token cannot
 *   be obtained or written.
 */
export async function writeIdentityTokenFile(): Promise<void> {
  const path = process.env.ANTHROPIC_IDENTITY_TOKEN_FILE;
  if (!path) {
    return;
  }
  if (!process.env.ANTHROPIC_FEDERATION_RULE_ID) {
    throw new Error("ANTHROPIC_IDENTITY_TOKEN_FILE is set but ANTHROPIC_FEDERATION_RULE_ID is not");
  }
  const output = await new STSClient({}).send(
    new GetWebIdentityTokenCommand({ Audience: [AUDIENCE], SigningAlgorithm: "RS256", DurationSeconds: TOKEN_DURATION_SEC }),
  );
  if (!output.WebIdentityToken) {
    throw new Error("sts:GetWebIdentityToken returned no token");
  }
  const tempPath = `${path}.${process.pid}.tmp`;
  await writeFile(tempPath, output.WebIdentityToken, { mode: 0o600 });
  await rename(tempPath, path);
}
