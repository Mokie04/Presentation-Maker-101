import { z } from 'zod';

/** Automatic and batch sources. Cloudflare is exclusive to explicit, single-image requests. */
export const imageSourceSchema = z.enum(['ai', 'pexels', 'auto']);
export const singleImageSourceSchema = z.enum([...imageSourceSchema.options, 'cloudflare']);
export type SingleImageSource = z.infer<typeof singleImageSourceSchema>;
