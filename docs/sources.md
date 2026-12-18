# Updating the source catalog

The [sources package](../packages/sources) contains a generated catalog of endpoint metadata. Building Kitchen does not require a documentation download.

To refresh the catalog, prepare a local cache at `artifacts/provider-docs/`.

1. Save the FMP documentation text with headings and stable endpoint URLs in `fmp-lines.txt`. Put optional tool metadata in `fmp-tools.json` as an array of name and description objects, or use `[]`.
2. Save the SEC API reference index as `sec-index.md` and individual endpoint documents as `sec-<slug>.md`.
3. Run `python3 scripts/generate-source-catalog.py`. Inspect additions and removals against the vendor references before changing any count assertions. Format the generated file with Prettier and run `npm run check`.

Keep raw vendor material and credentials out of commits. Test adapters with fixtures and distinguish catalog coverage from verified account access.
