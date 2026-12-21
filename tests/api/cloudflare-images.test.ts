import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/generate-image/route';
import { ONE_PIXEL_PNG, WIDESCREEN_PNG } from '../helpers/images';

const account = 'a'.repeat(32);
const upstream = vi.fn<typeof fetch>();
const generate = (options: object = {}) => POST(new NextRequest('http://localhost/api/generate-image', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ source: 'cloudflare', prompt: '  A bean sprouting  ', slideIndex: 1, ...options }),
}));

beforeEach(() => {
  upstream.mockReset();
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', account);
  vi.stubEnv('CLOUDFLARE_API_TOKEN', 'test-secret');
  vi.stubEnv('PEXELS_API_KEY', 'would-fallback');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('on-demand Cloudflare generation', () => {
  it('sends just the edited prompt and fixed 1024×576 dimensions once, server-side', async () => {
    upstream.mockResolvedValueOnce(Response.json({ success: true, result: { image: WIDESCREEN_PNG } }));
    const res = await generate({ title: 'Private title', width: 200, height: 300, model: 'other' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ base64: WIDESCREEN_PNG, slideIndex: 1 });
    expect(upstream).toHaveBeenCalledOnce();
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store' });
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer test-secret');
    expect(headers.has('content-type')).toBe(false);
    expect(Object.fromEntries(init?.body as FormData)).toEqual({ prompt: 'A bean sprouting', width: '1024', height: '576' });
  });

  it.each([['CLOUDFLARE_API_TOKEN', ''], ['CLOUDFLARE_ACCOUNT_ID', '../other']])('fails closed for invalid %s', async (key, value) => {
    vi.stubEnv(key, value);
    const res = await generate();
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('test-secret');
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['rate limit', 429, 429], ['provider failure', 500, 502], ['invalid response', 200, 502],
  ] as const)('handles %s without leaking upstream errors, retries or fallback', async (_, status, expected) => {
    upstream.mockResolvedValueOnce(new Response('private upstream detail', { status }));
    const res = await generate();
    expect(res.status).toBe(expected);
    expect(await res.text()).not.toMatch(/private upstream detail|test-secret/);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([ONE_PIXEL_PNG, 'failed', '/9j/2Q==', ''])('rejects malformed or mis-sized images (%#)', async image => {
    upstream.mockResolvedValueOnce(Response.json({ success: true, result: { image } }));
    expect((await generate()).status).toBe(502);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('never opts into Cloudflare when the caller omits the source', async () => {
    vi.stubEnv('PEXELS_API_KEY', '');
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    try {
      expect((await generate({ source: undefined })).status).toBe(500);
      expect(upstream).not.toHaveBeenCalled();
    } finally { vi.restoreAllMocks(); }
  });
});
