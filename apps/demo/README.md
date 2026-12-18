# Flow

Flow is a React and Express example host for the [Kitchen SDK](../../packages/sdk). Its conversation UI is primarily in Chinese. It illustrates how a host can register connectors, compile a plan, inspect its graph and TypeScript, and persist local events.

From the repository root, run `npm ci` and `npm run demo`. Open http://127.0.0.1:5173. For an offline SDK walkthrough, run `npm run build -w @flow-kitchen/sdk` followed by `npm run example`.

## Optional services

Copy `.env.example` to `.env` in the repository root. Set `LLM_PROVIDER` to `openai` or `anthropic`, then supply `LLM_MODEL` and `LLM_API_KEY` for chat. Use `LLM_BASE_URL` only for a trusted compatible endpoint. Restart the server after changing settings.

FMP and SEC API adapters use `FMP_API_KEY` and `SEC_API_KEY`. The optional decision adapter uses `TYPESAFE_API_KEY`. Market data access depends on provider entitlements. Model and data requests can incur charges.

Try asking for five one-minute NVDA bars from FMP on a specified trading day and a local event containing the result. Review the selected source and date before execution. The local event sink stages an event for SQLite persistence. External messaging requires a separate authorized sink.

## Host integration

- `GET /api/dialog/connectors` returns enabled connector descriptors.
- `POST /api/dialog/cook` accepts a JSON object containing `input` and optional `bindings`.
- `POST /api/dialog/run` accepts a JSON object containing `dish` and can perform real operations.
- The chat planner uses the same registry and Dish validation. The server stores local state under `data/` by default.

Keep the example on loopback. Use synthetic prompts and evidence while experimenting. Inspect generated code and provider access before execution.
