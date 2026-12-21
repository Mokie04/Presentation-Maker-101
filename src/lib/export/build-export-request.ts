import { DEFAULT_THEME_ID } from '@/lib/themes';
import { hasWireImageFormat, isUsableImage, MAX_SLIDE_IMAGE_CHARS, toRawBase64 } from '@/lib/slide-image';
import { hasVisual, slideLayoutFor } from '@/lib/slide-theme';
import type { PresentationData } from '@/types/presentation';
import { CLIENT_EXPORT_BUDGET_CHARS } from './limits';

export interface PptxExportInput {
  presentationData: PresentationData;
  slideImages: Record<number, string>;
  session: string;
  themeId?: string;
}

export interface PptxExportOptions {
  compress: (image: string, maxDimension: number) => Promise<string>;
  budgetChars?: number;
}

export interface ImageReplacement {
  index: number;
  preview: string;
  original: string;
}

// A dropped image takes its credit with it, so the PowerPoint never credits an image it does not contain.
function withoutCredits(presentationData: PresentationData, indexes: number[]): PresentationData {
  if (!indexes.some((index) => presentationData.slides[index]?.imageMetadata)) return presentationData;
  return {
    ...presentationData,
    slides: presentationData.slides.map((slide, index) => {
      if (!indexes.includes(index) || !slide.imageMetadata) return slide;
      const uncredited = { ...slide };
      delete uncredited.imageMetadata;
      return uncredited;
    }),
  };
}

/** Budget the layout request independently of the original pictures in the downloaded file. */
export async function buildPptxExportRequest(
  { presentationData, slideImages, session, themeId }: PptxExportInput,
  { compress, budgetChars = CLIENT_EXPORT_BUDGET_CHARS }: PptxExportOptions
): Promise<{ body: string; droppedImageIndexes: number[]; replacements: ImageReplacement[] }> {
  const images: Record<number, string> = {};
  // Allow roughly 8 characters per RGBA pixel including base64 and room for text.
  // Multiples of 16 preserve 16:9 exactly, including on long decks.
  const count = Object.values(slideImages).filter(isUsableImage).length;
  const side = Math.sqrt(budgetChars / (8 * Math.max(1, count)));
  const previewSize = Math.max(16, Math.min(256, Math.floor(side / 16) * 16));
  await Promise.all(Object.entries(slideImages).map(async ([key, value]) => {
    images[Number(key)] = isUsableImage(value) ? await compress(value, previewSize) : value;
  }));

  const candidates = Object.keys(images).map(Number)
    .filter((index) => isUsableImage(images[index]))
    .sort((a, b) => b - a);
  const droppedImageIndexes = Object.keys(images).map(Number)
    .filter((index) => isUsableImage(slideImages[index]) && !isUsableImage(images[index]));
  const serialize = () => JSON.stringify({
    presentationData: withoutCredits(presentationData, droppedImageIndexes),
    slideImages: images,
    session,
    ...(themeId !== undefined && themeId !== DEFAULT_THEME_ID && { themeId }),
  });

  let body = serialize();
  // Include originals directly when they fit. Base64 characters need no JSON escaping.
  let spare = budgetChars - new TextEncoder().encode(body).byteLength;
  let restored = false;
  for (const index of [...candidates].reverse()) {
    const original = toRawBase64(slideImages[index]);
    const extra = original.length - images[index].length;
    if (original.length > MAX_SLIDE_IMAGE_CHARS || extra > Math.max(0, spare) || !hasWireImageFormat(original)) continue;
    images[index] = original;
    spare -= extra;
    restored = true;
  }
  if (restored) body = serialize();

  for (const index of candidates) {
    if (spare >= 0) break;
    delete images[index];
    droppedImageIndexes.push(index);
    body = serialize();
    spare = budgetChars - new TextEncoder().encode(body).byteLength;
  }
  const replacements: ImageReplacement[] = [];
  for (const index of candidates) {
    const slide = presentationData.slides[index];
    const preview = images[index];
    if (!preview || !slide || !(slideLayoutFor(index) === 'title' ? slide.imageMetadata : hasVisual(slide))) continue;
    const original = toRawBase64(slideImages[index]);
    if (preview !== original && hasWireImageFormat(original)) replacements.push({ index, preview, original });
  }
  // Still over budget with every image gone: send it anyway and let the server answer 413.
  return { body, droppedImageIndexes, replacements };
}
