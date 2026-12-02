locals {
  function_url_host = trimsuffix(trimprefix(aws_lambda_function_url.agent.function_url, "https://"), "/")
}

resource "mackerel_service" "demo" {
  name = "claude-agent-via-webhook-demo"
  memo = "PoC for claude-agent-via-webhook. Metrics are posted by scripts/post-demo-metrics.ts."
}

resource "mackerel_monitor" "demo_error_rate" {
  name                  = "claude-agent-via-webhook-demo: error rate is high"
  notification_interval = 0
  memo                  = <<-EOT
    # 初動で見ること
    - demo.error_rate.percent が上がり始めた時刻と、demo.requests.count・demo.latency.p95 が同じ時刻に変わったか
    - リクエスト数が増えていればトラフィック起因、変わらずにレイテンシだけ伸びていれば依存先の遅延を疑う
    - 同じ時間帯にほかのアラートが出ていないか
  EOT

  service_metric {
    service  = mackerel_service.demo.name
    metric   = "demo.error_rate.percent"
    operator = ">"
    warning  = 5
    critical = 10
    duration = 1
  }
}

resource "mackerel_channel" "agent" {
  name = "${local.name}: Lambda Function URL"

  webhook {
    url    = "https://${urlencode(var.webhook_basic_user)}:${urlencode(var.webhook_basic_secret)}@${local.function_url_host}/webhook"
    events = ["alert"]
  }
}

resource "mackerel_notification_group" "demo_to_agent" {
  name                         = "${local.name}: demo alerts to the agent"
  notification_level           = "all"
  child_notification_group_ids = []
  child_channel_ids            = [mackerel_channel.agent.id]

  monitor {
    id           = mackerel_monitor.demo_error_rate.id
    skip_default = true
  }
}
