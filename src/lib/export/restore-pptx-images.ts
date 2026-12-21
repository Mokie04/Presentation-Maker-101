import JSZip from 'jszip';
import { sniffImageMime } from '@/lib/slide-image';
import type { ImageReplacement } from './build-export-request';

/** Replace only verified layout previews. Keep the theme, crop, credit and slide XML intact. */
export async function restorePptxImages(file: Blob, replacements: ImageReplacement[]): Promise<Blob> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  for (const { index, preview, original } of replacements) {
    // PptxGenJS writes one picture per slide. Decorations are native shapes.
    const extension = sniffImageMime(original) === 'image/png' ? 'png' : 'jpeg';
    const path = `ppt/media/image-${index + 1}-1.${extension}`;
    const picture = zip.file(path);
    if (!picture || await picture.async('base64') !== preview) {
      throw new Error(`Could not verify the original picture for slide ${index + 1}. Please export again.`);
    }
    // JPEG and PNG already carry their own compression.
    zip.file(path, original, { base64: true, compression: 'STORE' });
  }
  return zip.generateAsync({ type: 'blob', mimeType: file.type, compression: 'DEFLATE' });
}
