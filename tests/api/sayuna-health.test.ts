import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/sayuna-health/route';

function request(appId = 4) {
  const seconds = Math.floor(Date.now() / 1000);
  const mac = createHmac('sha256', 'test-secret').update(`sayuna-health-v1\n${appId}\n${seconds}`).digest('hex');
  return new Request('https://example.test/api/sayuna-health', {
    method: 'POST', headers: { authorization: `Bearer ${seconds}.${mac}` }, body: 'caller-provided-topic',
  });
}

beforeEach(() => {
  vi.stubEnv('APPSTORE_SHARED_SECRET', ' test-secret ');
  vi.stubEnv('APPSTORE_AUTH_ENABLED', 'true');
  vi.stubEnv('TEXT_PROVIDER_BASE_URL', 'https://text.example.test/v1/');
  vi.stubEnv('TEXT_PROVIDER_API_KEY', 'private-text-key');
  vi.stubEnv('TEXT_PROVIDER_MODEL', 'private-model');
  vi.stubEnv('IMAGE_PROVIDER_API_KEY', 'private-image-key');
  vi.stubEnv('PEXELS_API_KEY', 'private-pexels-key');
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('requires the dedicated app signature even when session enforcement is disabled', async () => {
  vi.stubEnv('APPSTORE_AUTH_ENABLED', 'false');
  expect((await POST(new Request('https://example.test', { method: 'POST' }))).status).toBe(401);
  expect((await POST(request(9))).status).toBe(401);
  vi.stubEnv('APPSTORE_SHARED_SECRET', '');
  expect((await POST(request())).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});

it('checks text, image metadata and Pexels independently with no image creation or downloads', async () => {
  const calls = vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ error: 'private raw upstream error' }, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ id: 'dall-e-3' }))
    .mockResolvedValueOnce(Response.json({ photos: [{ src: 'https://untrusted.example' }] }));
  const response = await POST(request());
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    appId: 4,
    providers: [{ name: 'Text', status: 'quota', detail: 'rate_limit', httpStatus: 429 }, { name: 'Image model', status: 'ok' }, { name: 'Pexels', status: 'ok' }],
  });
  expect(calls.mock.calls.map(([url, init]) => [url, init?.method, new Headers(init?.headers).get('authorization')])).toEqual([
    ['https://text.example.test/v1/chat/completions', 'POST', 'Bearer private-text-key'],
    ['https://api.openai.com/v1/models/dall-e-3', 'GET', 'Bearer private-image-key'],
    ['https://api.pexels.com/v1/search?query=book&per_page=1', 'GET', 'private-pexels-key'],
  ]);
  expect(JSON.parse(String(calls.mock.calls[0][1]?.body))).toEqual({
    model: 'private-model', messages: [{ role: 'user', content: 'Write one short teaching slide title about adding 2 and 3. Return only a JSON object with "text" (one sentence) and "answer" (the numeric sum).' }], max_tokens: 96,
  });
});

it('skips the auto-mode placeholder, still testing Pexels when text is misconfigured', async () => {
  vi.stubEnv('IMAGE_PROVIDER_API_KEY', 'not-configured');
  vi.stubEnv('TEXT_PROVIDER_BASE_URL', '');
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: 'private' }, { status: 403 }));
  expect(await (await POST(request())).json()).toEqual({
    appId: 4, providers: [{ name: 'Text', status: 'missing' }, { name: 'Pexels', status: 'rejected', detail: 'permission', httpStatus: 403 }],
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('reports a missing explicitly selected image key without sending sentinel credentials', async () => {
  vi.stubEnv('IMAGE_SOURCE', 'ai');
  vi.stubEnv('TEXT_PROVIDER_API_KEY', 'not-configured');
  vi.stubEnv('IMAGE_PROVIDER_API_KEY', 'not-configured');
  vi.stubEnv('PEXELS_API_KEY', '');
  expect(await (await POST(request())).json()).toEqual({
    appId: 4, providers: [{ name: 'Text', status: 'missing' }, { name: 'Image model', status: 'missing' }],
  });
  expect(fetch).not.toHaveBeenCalled();
});
