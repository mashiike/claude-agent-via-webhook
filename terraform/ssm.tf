locals {
  agent_secrets = {
    MACKEREL_APIKEY      = var.mackerel_apikey
    SLACK_BOT_TOKEN      = var.slack_bot_token
    WEBHOOK_BASIC_SECRET = var.webhook_basic_secret
  }
  agent_settings = {
    for k, v in {
      WEBHOOK_BASIC_USER           = var.webhook_basic_user
      SLACK_CHANNEL_ID             = var.slack_channel_id
      ANTHROPIC_FEDERATION_RULE_ID = var.anthropic_federation_rule_id
      ANTHROPIC_ORGANIZATION_ID    = var.anthropic_organization_id
      ANTHROPIC_SERVICE_ACCOUNT_ID = var.anthropic_service_account_id
      ANTHROPIC_WORKSPACE_ID       = var.anthropic_workspace_id
      CLAUDE_MODEL                 = var.claude_model
    } : k => v if v != ""
  }
}

resource "aws_ssm_parameter" "agent_secret" {
  for_each = toset(["MACKEREL_APIKEY", "SLACK_BOT_TOKEN", "WEBHOOK_BASIC_SECRET"])

  name  = "${local.ssm_parameter_prefix}/${each.key}"
  type  = "SecureString"
  value = local.agent_secrets[each.key]
}

resource "aws_ssm_parameter" "agent_setting" {
  for_each = local.agent_settings

  name  = "${local.ssm_parameter_prefix}/${each.key}"
  type  = "String"
  value = each.value
}
