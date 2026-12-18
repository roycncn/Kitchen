# NVIDIA monitor example

This optional script combines market data and filing observations with a webhook delivery queue. The example date and reporting period are fixed. Set `MONITOR_DATE`, `MONITOR_TIMEZONE`, and `TARGET_PERIOD` explicitly for your use case. Review the thresholds in the adjacent environment template.

Run `npm run test:monitor` for offline tests. For a live read, supply `FMP_API_KEY` and `SEC_API_KEY` through the environment, then run `npm run monitor:nvda -- --once --dry-run`. Dry runs may contact providers and incur charges.

Only enable delivery after checking the destination and payload. Set `WEBHOOK_URL` and optionally `WEBHOOK_SECRET`, then omit `--dry-run`. Omitting `--once` enables polling. Keep local state and webhook credentials private.
