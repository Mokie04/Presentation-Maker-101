import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { NextRequest } from 'next/server';
import { POST as powerpoint } from '@/app/api/download-pptx/route';
import { POST as markdown } from '@/app/api/download-markdown/route';
import { WIDESCREEN_PNG } from '../../helpers/images';
import { pptxCredit } from './credit-samples';

const cases = [
  {
    metadata: { source: 'cloudflare', mimeType: 'image/png' },
    link: 'https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/',
    credit: 'Cloudflare — AI-generated with FLUX.2 Klein 4B',
  },
  {
    metadata: { source: 'pexels', photoId: 42, photographer: 'Ana Cruz', mimeType: 'image/png',
      sourceUrl: 'https://www.pexels.com/photo/sprout-42/', assetUrl: 'https://images.pexels.com/photos/42/plant.png' },
    link: 'https://www.pexels.com/photo/sprout-42/',
    credit: 'Pexels — Photo by Ana Cruz',
  },
];

describe.each(cases)('$metadata.source manual image', ({ metadata, link, credit }) => {
  const request = () => new NextRequest('http://localhost/export', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      presentationData: { subject: 'Science', topic: 'Plants', originalWriters: 'Teacher', slides: [
        { slideNumber: 1, part: 'Title Page', title: 'Plants', contentPoints: ['Roots'], visualDescription: 'A plant', imageMetadata: metadata },
      ] },
      slideImages: { 0: WIDESCREEN_PNG },
    }),
  });
  it('keeps the 16:9 image and linked credit on the title slide', async () => {
    const response = await powerpoint(request());
    expect(response.status).toBe(200);
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    expect(await pptxCredit(zip)).toMatchObject({ visible: credit, hyperlinks: [link] });
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string');
    const [, width, height] = xml.match(/<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/)!;
    expect(Number(width) / Number(height)).toBeCloseTo(16 / 9, 5);
    expect(Number(width) / 914400).toBeGreaterThan(4.5);
  });
  it('preserves the source link in the outline', async () => {
    const response = await markdown(request());
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(link);
  });
});
