export * from './types.js';
export { endpoints } from './catalog.generated.js';
import { endpoints } from './catalog.generated.js';
import type { EndpointDefinition, ProviderId, SourceMode } from './types.js';
export const providers = [
  {
    id: 'fmp' as const,
    name: 'Financial Modeling Prep',
    shortName: 'FMP',
    docs: 'https://site.financialmodelingprep.com/developer/docs',
  },
  {
    id: 'sec-api' as const,
    name: 'SEC API',
    shortName: 'SEC API',
    docs: 'https://sec-api.io/api-reference',
  },
];
export function endpoint(id: string): EndpointDefinition {
  const found = endpoints.find((e) => e.id === id);
  if (!found) throw new Error(`Unknown registered endpoint: ${id}`);
  return found;
}
export function searchEndpoints(
  options: { provider?: ProviderId; mode?: SourceMode; category?: string; query?: string } = {},
) {
  const query = options.query?.toLowerCase().trim();
  return endpoints.filter(
    (e) =>
      (!options.provider || e.provider === options.provider) &&
      (!options.mode || e.mode === options.mode) &&
      (!options.category ||
        e.category === options.category ||
        e.categories?.includes(options.category)) &&
      (!query ||
        [e.id, e.name, e.category, e.url, ...(e.categories ?? [])]
          .join(' ')
          .toLowerCase()
          .includes(query)),
  );
}
