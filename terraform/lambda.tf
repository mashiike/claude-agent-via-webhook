resource "aws_ecr_repository" "agent" {
  name                 = local.name
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
}

resource "aws_ecr_lifecycle_policy" "agent" {
  repository = aws_ecr_repository.agent.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "keep the latest 10 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 10
      }
      action = { type = "expire" }
    }]
  })
}

resource "terraform_data" "placeholder_image" {
  triggers_replace = [aws_ecr_repository.agent.repository_url]

  provisioner "local-exec" {
    environment = {
      REGISTRY   = split("/", aws_ecr_repository.agent.repository_url)[0]
      REPOSITORY = aws_ecr_repository.agent.repository_url
      REGION     = data.aws_region.current.region
    }
    command = <<-EOT
      set -eu
      aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"
      docker pull --platform linux/arm64 public.ecr.aws/lambda/provided:al2023
      docker tag public.ecr.aws/lambda/provided:al2023 "$REPOSITORY:placeholder"
      docker push "$REPOSITORY:placeholder"
    EOT
  }
}

resource "aws_iam_role" "agent" {
  name = local.name
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "agent_logs" {
  role       = aws_iam_role.agent.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "agent" {
  name = "${local.name}-runtime"
  role = aws_iam_role.agent.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadSettingsAtInit"
        Effect   = "Allow"
        Action   = ["ssm:GetParametersByPath"]
        Resource = "arn:aws:ssm:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:parameter${local.ssm_parameter_prefix}"
      },
      {
        Sid      = "MintIdentityTokenForClaudePlatform"
        Effect   = "Allow"
        Action   = ["sts:GetWebIdentityToken"]
        Resource = "*"
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "agent" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
}

resource "aws_lambda_function" "agent" {
  function_name = local.name
  role          = aws_iam_role.agent.arn
  package_type  = "Image"
  image_uri     = "${aws_ecr_repository.agent.repository_url}:placeholder"
  architectures = ["arm64"]

  lifecycle {
    ignore_changes = all
  }

  depends_on = [terraform_data.placeholder_image, aws_cloudwatch_log_group.agent, aws_iam_role_policy_attachment.agent_logs]
}

resource "aws_lambda_function_url" "agent" {
  function_name      = aws_lambda_function.agent.function_name
  authorization_type = "NONE"
}
