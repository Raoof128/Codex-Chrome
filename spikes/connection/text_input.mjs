import { z } from 'zod';

// Offsets are UTF-16 positions in the normalized result, including newlines.
export const textOptions = {
  offset: z.number().int().min(0).max(500000).optional(),
  limit: z.number().int().min(1).max(24000).optional(),
  snapshot: z.string().regex(/^[0-9a-f]{64}$/).optional()
    .describe('Repeat with nextOffset and the same options to detect changed text.'),
  query: z.string().min(1).max(80).refine(s => s.trim() && !/[\p{C}\p{Z}]/u.test(s.replaceAll(' ', '')))
    .optional().describe('Literal phrase across inline formatting. Return matching passages only.'),
};
export const textScope = z.enum(['page', 'main']);
