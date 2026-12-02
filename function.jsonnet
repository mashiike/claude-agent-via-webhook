local must_env = std.native('must_env');
local tfstate = std.native('tfstate');

{
  FunctionName: tfstate('aws_lambda_function.agent.function_name'),
  Role: tfstate('aws_iam_role.agent.arn'),
  PackageType: 'Image',
  Code: {
    ImageUri: tfstate('aws_ecr_repository.agent.repository_url') + ':' + must_env('IMAGE_TAG'),
  },
  Architectures: ['arm64'],
  MemorySize: 2048,
  Timeout: 900,
  EphemeralStorage: { Size: 1024 },
  Environment: {
    Variables: {
      SSM_PARAMETER_PREFIX: '/claude-agent-via-webhook',
      HOME: '/tmp',
      ANTHROPIC_IDENTITY_TOKEN_FILE: '/tmp/anthropic-identity-token',
    },
  },
}
