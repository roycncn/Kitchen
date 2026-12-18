# @flow-kitchen/sources

Apache-2.0 · TypeScript / ESM · Node.js 22+

FMP and SEC API endpoint catalog, HTTP requests, bounded pagination/batches, downloads and native WebSocket Sources. Independent of the React demo. Packages are workspace-buildable; not yet published to npm.

```ts
import { SourceClient, searchEndpoints } from '@flow-kitchen/sources';

const sources = new SourceClient({
  credentials: { fmp: process.env.FMP_API_KEY, 'sec-api': process.env.SEC_API_KEY },
});
const quote = await sources.request('fmp-quote', { symbol: 'NVDA' });
const matches = searchEndpoints({ provider: 'sec-api', query: 'query' });

const filings = await sources.request('sec-query-api', {
  query: 'ticker:NVDA AND formType:"10-Q"', from: '0', size: '10',
});
for await (const page of sources.pages('sec-query-api', {
  query: 'ticker:NVDA', size: '50',
}, { maxPages: 3 })) {
  console.log(page.observedAt, page.data);
}

const results = await sources.batch([
  { endpoint: 'fmp-quote', parameters: { symbol: 'NVDA' } },
  { endpoint: 'fmp-quote', parameters: { symbol: 'MSFT' } },
], { concurrency: 2 }); // ordered per-item success/error, not all-or-nothing

// A finite observation for a finite DAG Run. No events is not evidence of absence.
const window = await sources.collect('sec-stream-filings', {
  ticker: 'NVDA', formTypes: ['10-Q', 'NT 10-Q'],
}, { durationMs: 5000, maxMessages: 20 });

// Long-lived consumers use stream() and supply AbortSignal / their own lifecycle.
// for await (const event of sources.stream(id, parameters, { signal })) { ... }
```

Bind a concrete Source for compilation:

```ts
const source = sources.bind({
  id: 'nvda-quote', name: 'NVIDIA quote', endpoint: 'fmp-quote',
  parameters: { symbol: 'NVDA' }, createdAt: new Date().toISOString(),
});
registry.register(source); // contract: source-result/v1, input: {}, sourceMode: live
// Or registry.register(sources.capability('fmp-quote')) for parameterized DAG inputs.
```

`bind()` freezes parameters; changing the caller's object does not change execution. The host's optional `onResult(instanceId, result)` can archive observations. Changing the source binding selects historical observations; supplying an old date to a current endpoint does not create point-in-time data.

`download(id, parameters)` returns a Web `ReadableStream`, content type and length. The caller owns byte limits and storage. `request()` defaults to a 10 MB bound and 30-second timeout, configurable via client options. It never eagerly downloads an entire dataset archive by default. `pages()` stops at its page budget, a short page, a provider cap or a repeated page; it does not guarantee exhaustive results.

Catalog snapshot 2026-12-09: **246 FMP operations** (243 stable REST paths plus 3 documented legacy WebSocket hosts), **54 SEC API operations** (50 reference definitions, 3 bulk variants, 1 stream). Catalog inclusion is not a claim of account entitlement or live verification of every operation. The vendor's legacy WS hosts remain necessary because the FMP dataset page's example URL redirected to a website during verification. Provider responses retain a generic JSON/text/binary envelope; this package does not claim fully typed per-endpoint response fields. Optional FMP parameter hints are supplemented by explicit additional parameters.

`@flow-kitchen/sources/catalog` is safe for browser metadata. The main client, credentials, sockets and downloads belong on the server. No credentials are included in capability descriptors, results or catalog. Native SEC stream filters are applied locally; neither stream guarantees replay, reconnect continuity or gap-free delivery. A bounded queue overflow and unexpected disconnect fail explicitly.
