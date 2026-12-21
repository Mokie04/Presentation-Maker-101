import imageSize from 'image-size';
import { PublicError } from '@/lib/api/public-error';
import { getCloudflareConfig } from '@/lib/env';
import { hasWireImageFormat, isUsableImage, MAX_SLIDE_IMAGE_CHARS } from '@/lib/slide-image';
import { boundedFetch } from '../bounded-fetch';
import type { ImageProvider } from './types';

const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const WIDTH = 1024;
const HEIGHT = 576;
const unavailable = () => new PublicError('Cloudflare image generation is unavailable. Try another image source.', 503);
const failed = () => new PublicError('Cloudflare could not generate this image. Try a different prompt or image source.', 502);

export function createCloudflareImageProvider(signal?: AbortSignal): ImageProvider {
  return {
    id: 'cloudflare',
    async generate({ description }) {
      const config = getCloudflareConfig();
      if (!config) throw unavailable();
      const form = new FormData();
      form.set('prompt', description);
      form.set('width', String(WIDTH));
      form.set('height', String(HEIGHT));
      const url = `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/ai/run/${MODEL}`;
      try {
        return await boundedFetch(url, {
          limitBytes: MAX_SLIDE_IMAGE_CHARS + 16 * 1024,
          timeoutMs: 60_000,
          headers: { Authorization: `Bearer ${config.apiToken}` },
          fetchFn: (input, init) => fetch(input, {
            ...init, method: 'POST', body: form, cache: 'no-store',
            signal: signal && init?.signal ? AbortSignal.any([signal, init.signal]) : init?.signal,
          }),
          errors: {
            timeout: () => new PublicError('Cloudflare image generation timed out.', 504),
            tooLarge: failed,
            http: ({ status }) => {
              if (status === 429) return new PublicError('Cloudflare image limit reached. Try later or choose another source.', 429);
              if (status === 401 || status === 403) return unavailable();
              return failed();
            },
          },
        }, async (_, read) => {
          const data = JSON.parse((await read()).toString('utf8'));
          const image = data?.result?.image;
          if (data?.success !== true || typeof image !== 'string' || image.length > MAX_SLIDE_IMAGE_CHARS ||
              !isUsableImage(image) || !hasWireImageFormat(image)) throw failed();
          const size = imageSize(Buffer.from(image, 'base64'));
          if (size.width !== WIDTH || size.height !== HEIGHT) throw failed();
          return image;
        });
      } catch (error) {
        // Never log or forward the upstream response, credentials or teacher prompt.
        throw error instanceof PublicError ? error : failed();
      }
    },
  };
}
