import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as search } from '@/app/api/pexels-images/search/route';
import { POST as select } from '@/app/api/pexels-images/select/route';
import { ONE_PIXEL_PNG } from '../helpers/images';

const photo = {
  id: 42, alt: 'Green rice fields', photographer: 'Ana Cruz', url: 'https://www.pexels.com/photo/green-rice-42/',
  src: { medium: 'https://images.pexels.com/photos/42/small.png', landscape: 'https://images.pexels.com/photos/42/wide.png' },
};
const upstream = vi.fn<typeof fetch>();
const request = (body: object) => new NextRequest('http://localhost/api/pexels-images', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.stubEnv('PEXELS_API_KEY', 'pexels-secret');
  upstream.mockReset();
  vi.stubGlobal('fetch', upstream);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('manual Pexels library', () => {
  it('searches exact terms and only returns trusted previews and links', async () => {
    upstream.mockResolvedValueOnce(Response.json({ photos: [
      { ...photo, url: 'https://evil.example/photo/42/' },
      { ...photo, src: { ...photo.src, medium: 'https://evil.example/photos/42.png' } }, photo,
    ] }));
    const response = await search(request({ query: '  rice fields  ' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ candidates: [
      { source: 'pexels', selectable: true, photoId: 42, title: photo.alt, photographer: photo.photographer,
        previewUrl: photo.src.medium, sourceUrl: photo.url },
    ] });
    const [url, init] = upstream.mock.calls[0];
    expect(new URL(String(url)).searchParams.get('query')).toBe('rice fields');
    expect(new Headers(init?.headers).get('authorization')).toBe('pexels-secret');
  });

  it('reloads authoritative metadata and never forwards the API key to the image CDN', async () => {
    upstream.mockResolvedValueOnce(Response.json(photo)).mockResolvedValueOnce(
      new Response(Buffer.from(ONE_PIXEL_PNG, 'base64'), { headers: { 'Content-Type': 'image/png' } }));
    const response = await select(request({ photoId: 42, photographer: 'forged', assetUrl: 'https://evil.example' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ base64: ONE_PIXEL_PNG, metadata: {
      source: 'pexels', mimeType: 'image/png', assetUrl: photo.src.landscape, photoId: 42,
      photographer: photo.photographer, sourceUrl: photo.url,
    } });
    expect(upstream.mock.calls.map(([url]) => url)).toEqual(['https://api.pexels.com/v1/photos/42', photo.src.landscape]);
    expect(new Headers(upstream.mock.calls[1][1]?.headers).has('authorization')).toBe(false);
  });

  it.each([{}, { photoId: '42' }, { photoId: 0 }, { photoId: -1 }, { photoId: 0.2 }])('refuses invalid IDs %#', async input => {
    expect((await select(request(input))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('rejects a truncated JPEG before it can break PowerPoint export', async () => {
    upstream.mockResolvedValueOnce(Response.json(photo)).mockResolvedValueOnce(
      new Response(Buffer.from('/9j/2Q==', 'base64'), { headers: { 'Content-Type': 'image/jpeg' } }));
    expect((await select(request({ photoId: 42 }))).status).toBe(502);
  });

  it.each([{ ...photo, id: 43 }, { ...photo, src: { ...photo.src, landscape: 'https://evil.example/a.png' } }])(
    'rejects mismatched or untrusted upstream photos %#', async data => {
      upstream.mockResolvedValueOnce(Response.json(data));
      expect((await select(request({ photoId: 42 }))).status).toBe(502);
      expect(upstream).toHaveBeenCalledOnce();
    });

  it('handles missing configuration without network access', async () => {
    vi.stubEnv('PEXELS_API_KEY', '');
    expect((await search(request({ query: 'plants' }))).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
});
