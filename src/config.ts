import { GetParametersByPathCommand, SSMClient } from "@aws-sdk/client-ssm";

const CLAUDE_PLATFORM_SETTING_NAMES = [
  "ANTHROPIC_FEDERATION_RULE_ID",
  "ANTHROPIC_ORGANIZATION_ID",
  "ANTHROPIC_SERVICE_ACCOUNT_ID",
  "ANTHROPIC_WORKSPACE_ID",
] as const;

/** The settings the handler and the agent use, resolved once during the Lambda Init phase. */
export type InitConfig = {
  mackerelApiKey: string;
  slackBotToken: string;
  slackChannelId: string;
  webhookBasicUser: string;
  webhookBasicSecret: string;
  model: string;
};

/**
 * Resolves the settings. Each one is read from the environment variable of the same name when it is set (local runs),
 * and otherwise from the SSM Parameter Store parameter `${SSM_PARAMETER_PREFIX}/<name>` (Lambda), where Terraform
 * stores them.
 *
 * The Claude Platform WIF settings (`ANTHROPIC_FEDERATION_RULE_ID` and friends) found in SSM are exported to
 * `process.env`, so that Claude Code started by the Agent SDK inherits them.
 *
 * @throws Error when a required setting is neither in the environment nor in SSM.
 */
export async function loadInitConfig(): Promise<InitConfig> {
  const prefix = process.env.SSM_PARAMETER_PREFIX;
  const fromSsm = prefix ? await getParametersUnder(prefix) : new Map<string, string>();
  const optional = (name: string): string | undefined => process.env[name] || fromSsm.get(name);
  const required = (name: string): string => {
    const value = optional(name);
    if (!value) {
      throw new Error(`${name} is neither set in the environment nor stored in SSM${prefix ? ` under ${prefix}` : ""}`);
    }
    return value;
  };

  for (const name of CLAUDE_PLATFORM_SETTING_NAMES) {
    const value = optional(name);
    if (value) {
      process.env[name] = value;
    }
  }

  return {
    mackerelApiKey: required("MACKEREL_APIKEY"),
    slackBotToken: required("SLACK_BOT_TOKEN"),
    slackChannelId: required("SLACK_CHANNEL_ID"),
    webhookBasicUser: required("WEBHOOK_BASIC_USER"),
    webhookBasicSecret: required("WEBHOOK_BASIC_SECRET"),
    model: optional("CLAUDE_MODEL") || "claude-sonnet-5-5",
  };
}

async function getParametersUnder(prefix: string): Promise<Map<string, string>> {
  const ssm = new SSMClient({});
  const values = new Map<string, string>();
  let nextToken: string | undefined;
  do {
    const output = await ssm.send(new GetParametersByPathCommand({ Path: prefix, WithDecryption: true, NextToken: nextToken }));
    for (const parameter of output.Parameters ?? []) {
      if (parameter.Name !== undefined && parameter.Value !== undefined) {
        values.set(parameter.Name.slice(prefix.length + 1), parameter.Value);
      }
    }
    nextToken = output.NextToken;
  } while (nextToken);
  return values;
}
