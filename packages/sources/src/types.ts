import type { Json } from '@flow-kitchen/sdk';
export type ProviderId = 'fmp' | 'sec-api';
export type SourceMode = 'request' | 'batch' | 'download' | 'stream';
export type ParameterDefinition = {
  name: string;
  location: 'query' | 'path' | 'body' | 'subscription';
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'json';
  required: boolean;
  example?: Json;
  default?: Json;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  format?: 'date' | 'datetime';
};
export type EndpointDefinition = {
  id: string;
  provider: ProviderId;
  name: string;
  category: string;
  categories?: string[];
  method: 'GET' | 'POST' | 'WS';
  url: string;
  mode: SourceMode;
  parameters: ParameterDefinition[];
  sample: Record<string, Json>;
  docs: string;
  response: 'json' | 'text' | 'binary' | 'auto';
  additionalParameters: boolean;
  pagination?: {
    cursor: string;
    size: string;
    kind: 'page' | 'offset';
    maxOffset?: number;
    defaultSize: number;
  };
  notes?: string[];
  snapshotDate: string;
};
export type SourceResult = {
  provider: ProviderId;
  endpoint: string;
  observedAt: string;
  mode: SourceMode;
  parameters: Record<string, Json>;
  contentType: string;
  data: Json;
  pagination?: { next: Record<string, Json> | null; capped: boolean };
  window?: { startedAt: string; endedAt: string; reason: 'duration' | 'messages' | 'closed' };
};
export type SourceInstance = {
  id: string;
  name: string;
  endpoint: string;
  parameters: Record<string, Json>;
  createdAt: string;
  window?: { maxMessages: number; durationMs: number };
};
export type Credentials = Partial<Record<ProviderId, string>>;
