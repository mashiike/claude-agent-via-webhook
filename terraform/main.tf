terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74"
    }
    mackerel = {
      source  = "mackerelio-labs/mackerel"
      version = "~> 0.14.0"
    }
  }
}

provider "aws" {}

provider "mackerel" {}

data "aws_caller_identity" "current" {}

data "aws_region" "current" {}

locals {
  name                 = "claude-agent-via-webhook"
  ssm_parameter_prefix = "/${local.name}"
}

variable "mackerel_apikey" {
  description = "Mackerel API key the agent uses through the Mackerel MCP server. Stored in SSM as MACKEREL_APIKEY. The Taskfile passes $MACKEREL_APIKEY."
  type        = string
  sensitive   = true
}

variable "slack_bot_token" {
  description = "Slack bot token (xoxb-...) with chat:write. Stored in SSM as SLACK_BOT_TOKEN. The Taskfile passes $SLACK_BOT_TOKEN."
  type        = string
  sensitive   = true

  validation {
    condition     = startswith(var.slack_bot_token, "xoxb-")
    error_message = "slack_bot_token must be a bot token starting with xoxb-."
  }
}

variable "webhook_basic_user" {
  description = "Basic auth user for the webhook, embedded in the Mackerel webhook URL and stored in SSM as WEBHOOK_BASIC_USER. The Taskfile passes $WEBHOOK_BASIC_USER."
  type        = string
}

variable "webhook_basic_secret" {
  description = "Basic auth password for the webhook. Stored in SSM as WEBHOOK_BASIC_SECRET and embedded in the Mackerel webhook URL. The Taskfile passes $WEBHOOK_BASIC_SECRET."
  type        = string
  sensitive   = true
}

variable "slack_channel_id" {
  description = "ID of the Slack channel the agent reports to (for example C0123456789). The bot must be a member. Stored in SSM as SLACK_CHANNEL_ID. Pass it via TF_VAR_slack_channel_id."
  type        = string
}

variable "anthropic_federation_rule_id" {
  description = "Claude Platform WIF federation rule ID (fdrl_...). Its subject must be the Lambda's IAM role. Stored in SSM as ANTHROPIC_FEDERATION_RULE_ID. Pass it via TF_VAR_anthropic_federation_rule_id."
  type        = string
}

variable "anthropic_organization_id" {
  description = "Claude Platform organization ID. Stored in SSM as ANTHROPIC_ORGANIZATION_ID. Pass it via TF_VAR_anthropic_organization_id."
  type        = string
}

variable "anthropic_service_account_id" {
  description = "Claude Platform service account ID (svac_...). Leave empty when the federation rule pins it."
  type        = string
  default     = ""
}

variable "anthropic_workspace_id" {
  description = "Claude Platform workspace ID (wrkspc_...). Required when the federation rule covers more than one workspace."
  type        = string
  default     = ""
}

variable "claude_model" {
  description = "Claude model the agent runs on. Empty means the default in src/config.ts (claude-sonnet-5-5)."
  type        = string
  default     = ""
}

output "function_url" {
  description = "Function URL that receives Mackerel webhooks (append /webhook)."
  value       = aws_lambda_function_url.agent.function_url
}

output "ecr_repository_url" {
  description = "ECR repository the Lambda image is pushed to."
  value       = aws_ecr_repository.agent.repository_url
}
