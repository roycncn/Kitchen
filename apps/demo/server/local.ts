import { z } from '@flow-kitchen/sdk';
import { symbolInput } from './symbols.js';
const date = z.iso.date().optional();
export const newsParams = z.strictObject({
  symbol: symbolInput.optional(),
  date,
  lang: z
    .string()
    .regex(/^(?:[Ll]:)?[a-zA-Z]{2}$/)
    .optional()
    .describe('两位语言代码，例如 en'),
  limit: z.number().int().min(1).max(100).default(30),
});
export const barParams = z.strictObject({
  symbol: symbolInput,
  date,
  interval: z.enum(['1m', '1d']).default('1m'),
  limit: z.number().int().min(1).max(1500).default(390),
});

// Optional host extension. No database driver or catalog is required by the demo.
export type LocalReader = {
  (news: boolean, input: unknown, cache?: Map<string, Promise<unknown>>): Promise<unknown>;
  resolve(symbol: string, news: boolean, date?: string): Promise<string>;
};
