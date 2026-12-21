import { isUsableImage, sniffImageMime, toDataUrl, toRawBase64 } from '@/lib/slide-image';

const JPEG_QUALITY = 0.65;
const IMAGE_LOAD_TIMEOUT_MS = 15_000;
/** When an image cannot be re-encoded, send it as is only if it is small. */
const FALLBACK_MAX_CHARS = 150000;

/** Scales width and height down to fit a maxDimension square, keeping the aspect ratio; never scales up. */
export function fitWithin(width: number, height: number, maxDimension: number): { width: number; height: number } {
  if (width <= maxDimension && height <= maxDimension) return { width, height };
  if (width > height) return { width: maxDimension, height: Math.max(1, Math.round((height * maxDimension) / width)) };
  return { width: Math.max(1, Math.round((width * maxDimension) / height)), height: maxDimension };
}

/** A layout preview must use the original MIME type so the PowerPoint media relationship stays valid. */
export async function compressImageForExport(base64: string, maxDimension = 256): Promise<string> {
  if (typeof window === 'undefined') return base64;
  if (!isUsableImage(base64)) return base64;
  const fallback = () => (base64.length > FALLBACK_MAX_CHARS ? '' : base64);
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };
    const timer = setTimeout(() => finish(fallback()), IMAGE_LOAD_TIMEOUT_MS);
    // Only set crossOrigin for remote http(s) URLs; setting on data: URIs taints canvas in WebKit
    if (base64.startsWith('http://') || base64.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (settled) return;
      try {
        const { width, height } = fitWithin(img.width, img.height, maxDimension);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(fallback());
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const png = sniffImageMime(toRawBase64(base64)) === 'image/png';
        finish(toRawBase64(png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', JPEG_QUALITY)));
      } catch {
        finish(fallback());
      }
    };
    img.onerror = () => finish(fallback());
    try { img.src = toDataUrl(base64); } catch { finish(fallback()); }
  });
}
