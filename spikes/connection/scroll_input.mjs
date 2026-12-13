import { z } from 'zod';

export const scrollInput = z.strictObject({
  direction: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']),
  pixels: z.number().int().min(1).max(10000).optional()
    .describe('Distance in CSS pixels. Omit for 85% of the viewport or when jumping to top or bottom.'),
}).refine(({ direction, pixels }) => pixels === undefined || !['top', 'bottom'].includes(direction),
  'Omit pixels when jumping to top or bottom.');
