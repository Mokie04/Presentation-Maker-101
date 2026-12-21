import imageSize from 'image-size';
import { z } from 'zod';
import { PublicError } from '@/lib/api';
import { getPexelsConfig } from '@/lib/env';
import { pexelsAssetUrlSchema, pexelsSourceUrlSchema } from '@/lib/image-metadata';
import { boundedFetch } from '@/lib/providers/bounded-fetch';
import { downloadProviderImage } from '@/lib/providers/download-provider-image';
import { pexelsSearchEndpoint } from '@/lib/providers/pexels-provider';
import type { ImageLibrary } from './library';
import { IMAGE_LIBRARIES, MAX_DISPLAYED_CANDIDATES } from './types';

const selectInputSchema = z.object({ photoId: z.number().int().positive().safe() });
const photoSchema = z.object({
  id: selectInputSchema.shape.photoId, alt: z.string().nullish(), photographer: z.string().trim().min(1),
  url: pexelsSourceUrlSchema, src: z.object({ medium: pexelsAssetUrlSchema, landscape: pexelsAssetUrlSchema }),
});

function candidate(photo: z.output<typeof photoSchema>) {
  return {
    source: 'pexels' as const, photoId: photo.id, photographer: photo.photographer,
    title: photo.alt?.trim() || `Pexels photo ${photo.id}`, previewUrl: photo.src.medium, sourceUrl: photo.url,
  };
}

async function queryApi(url: string): Promise<unknown> {
  const apiKey = getPexelsConfig().apiKey?.trim();
  if (!apiKey) throw new PublicError('Pexels is unavailable. Choose another image source.', 503);
  return boundedFetch(url, {
    limitBytes: 512 * 1024, timeoutMs: 10_000, headers: { Authorization: apiKey },
    errors: {
      timeout: () => new PublicError('Pexels timed out. Please try again.', 504),
      tooLarge: () => new PublicError('Pexels response too large.', 502),
      http: ({ status }) => status === 429
        ? new PublicError('Pexels request limit reached. Please try later.', 429)
        : new PublicError('Pexels request failed.', 502),
    },
  }, async (_, read) => JSON.parse((await read()).toString('utf8')));
}

export const pexelsLibrary: ImageLibrary<typeof selectInputSchema> = {
  source: 'pexels',
  label: IMAGE_LIBRARIES.pexels.label,
  failureMessages: { search: 'Pexels search failed.', select: 'Pexels image retrieval failed.' },
  selectInputSchema,
  async search(query) {
    const { photos } = z.object({ photos: z.array(z.unknown()) }).parse(await queryApi(pexelsSearchEndpoint(query)));
    return photos.flatMap(item => {
      const photo = photoSchema.safeParse(item);
      return photo.success ? [{ ...candidate(photo.data), selectable: true as const }] : [];
    }).slice(0, MAX_DISPLAYED_CANDIDATES);
  },
  async select({ photoId }) {
    // Only send the key to the API. Ignore client-supplied URLs and credits.
    const result = photoSchema.safeParse(await queryApi(`https://api.pexels.com/v1/photos/${photoId}`));
    if (!result.success || result.data.id !== photoId) throw new PublicError('Invalid Pexels photo.', 502);
    const assetUrl = result.data.src.landscape;
    const base64 = await downloadProviderImage(assetUrl, { allowedHosts: ['images.pexels.com'] });
    let size;
    try { size = imageSize(Buffer.from(base64, 'base64')); }
    catch { throw new PublicError('Invalid Pexels image.', 502); }
    if ((size.type !== 'jpg' && size.type !== 'png') || !size.width || !size.height || size.width * size.height > 16_000_000) {
      throw new PublicError('Invalid or oversized Pexels image.', 502);
    }
    const mimeType = size.type === 'jpg' ? 'image/jpeg' : 'image/png';
    return { base64, metadata: { ...candidate(result.data), assetUrl, mimeType } };
  },
  mapError(error) { throw error; },
};
