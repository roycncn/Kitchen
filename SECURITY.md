# Security policy

Please report vulnerabilities privately through the repository's Security tab when private reporting is available. Otherwise, request a private contact channel from a maintainer without posting vulnerability details. Include affected versions and a minimal reproduction with synthetic inputs.

## Host responsibilities

- Authorize capabilities and destinations per caller. Keep credentials in server-side storage and rotate any exposed credentials.
- Restrict network egress and bound runtime, input size, and provider spend. Treat generated code, model output, and upstream data as untrusted.
- Review the plan before execution. Schema validation cannot verify business intent or delivery authorization.
- Protect exported plans, logs, prompts, receipts, and evidence. They can contain sensitive data. Redact them before sharing.
- Keep the sample app local. Require authentication, isolation, transport security, and access controls before exposing a host to other users.
