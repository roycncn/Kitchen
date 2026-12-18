# Contributing to Kitchen

Use Node.js 22.13+ and run `npm ci` from the repository root. Start with `npm run check` to build the workspaces, type-check the examples, run unit tests, and execute the inventory workflow.

Keep the SDK independent of the demo. Put provider-specific behavior in adapters and presentation in the React package or Flow. Document any breaking changes to contracts or serialized plans. Follow the [connector guide](packages/sdk/SOURCE-SINK.md) when adding an operation.

For monitor changes, run `npm run test:monitor`. For UI or server changes, install Chromium with `npx playwright install chromium` and run `npm run test:e2e` after building. Use deterministic model responses and synthetic data for tests.

Open a pull request with the problem, intended behavior, tests run, and any limitations. Omit credentials, customer data, deployment settings, and live traces. Report security issues through [the security policy](SECURITY.md).
