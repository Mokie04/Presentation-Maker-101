import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { buildPptxExportRequest } from '@/lib/export/build-export-request';
import { restorePptxImages } from '@/lib/export/restore-pptx-images';
import { buildPresentationPptx } from '@/lib/services/pptx-generator';
import type { PresentationData } from '@/types/presentation';
import { ONE_PIXEL_PNG } from '../../helpers/images';
import { pictureFixture } from '../../helpers/picture-cover-fixtures';

it('restores JPEG and PNG originals in a real PowerPoint without changing slide layout or credits', async () => {
  const slide = { part: 'Discussion', title: 'Water', contentPoints: ['Observe'], visualDescription: 'Water cycle' };
  const presentationData: PresentationData = {
    subject: 'Science', topic: 'Water', originalWriters: 'Teacher', slides: [
      { ...slide, slideNumber: 1, imageMetadata: { source: 'cloudflare', mimeType: 'image/jpeg' } },
      { ...slide, slideNumber: 2 },
    ],
  };
  const slideImages = { 0: pictureFixture('wide', 'jpg'), 1: pictureFixture('square', 'png') };
  const previews = { 0: pictureFixture('square', 'jpg'), 1: ONE_PIXEL_PNG };
  const budgetChars = JSON.stringify({ presentationData, slideImages: previews, session: 'S' }).length;
  const { body, replacements, droppedImageIndexes } = await buildPptxExportRequest(
    { presentationData, slideImages, session: 'S' },
    { compress: async value => value === slideImages[0] ? previews[0] : previews[1], budgetChars }
  );
  expect(droppedImageIndexes).toEqual([]);
  expect(replacements).toHaveLength(2);
  const request = JSON.parse(body);
  const buffer = await buildPresentationPptx(request.presentationData, request.slideImages);
  const before = await JSZip.loadAsync(buffer);
  const restored = await restorePptxImages(new Blob([new Uint8Array(buffer)]), replacements);
  const after = await JSZip.loadAsync(await restored.arrayBuffer());
  expect(await after.file('ppt/media/image-1-1.jpeg')!.async('base64')).toBe(slideImages[0]);
  expect(await after.file('ppt/media/image-2-1.png')!.async('base64')).toBe(slideImages[1]);
  for (const path of Object.keys(before.files).filter(name => /\.(xml|rels)$/.test(name))) {
    expect(await after.file(path)!.async('string'), path).toEqual(await before.file(path)!.async('string'));
  }
});
