// Shared source in Sayuna-AI-Apps/scripts/providerHealth.ts. Keep the app copy in sync.
// Runs on Cloudflare Workers, Vercel Edge and Node. No caller-supplied URLs or prompts.
export type ProviderCheck = {
  name: string;
  status: 'ok' | 'missing' | 'rejected' | 'quota' | 'timeout' | 'unavailable' | 'invalid' | 'unverified';
};

type HealthRequest = { method?: string; headers: Headers | Record<string, string | string[] | undefined> };
type Format = 'chat' | 'gemini' | 'anthropic' | ((json: unknown) => boolean);

export function missing(name: string): ProviderCheck {
  return { name, status: 'missing' };
}

type Answer = {
  choices?: { message?: { content?: unknown } }[];
  candidates?: { content?: { parts?: { text?: unknown; thought?: boolean }[] } }[];
  content?: { text?: unknown; thought?: boolean }[];
};

function answered(body: Answer | null, format: Format): boolean {
  if (typeof format === 'function') return format(body);
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
  if (format === 'chat') return text(body?.choices?.[0]?.message?.content);
  const parts = format === 'gemini' ? body?.candidates?.[0]?.content?.parts : body?.content;
  return Array.isArray(parts) && parts.some(part => !part?.thought && text(part?.text));
}

export async function probe(name: string, url: string, init: RequestInit, format: Format): Promise<ProviderCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password) return missing(name);
    const response = await fetch(url, { ...init, redirect: 'error', signal: controller.signal });
    if (!response.ok) {
      const code = response.status;
      return { name, status: code === 401 || code === 403 ? 'rejected'
        : code === 402 || code === 429 ? 'quota' : 'unavailable' };
    }
    const data = await response.json().catch(() => null) as Answer | null;
    if (controller.signal.aborted) return { name, status: 'timeout' };
    return { name, status: answered(data, format) ? 'ok' : 'invalid' };
  } catch {
    return { name, status: controller.signal.aborted ? 'timeout' : 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

// The signature covers a purpose, app ID and short window. An ordinary launch token
// cannot authorize a paid check. Never return provider content, URLs or exceptions.
export async function providerHealth(
  req: HealthRequest, appId: number, secret: () => string | undefined,
  run: () => Promise<ProviderCheck[]>,
): Promise<Response> {
  const reply = (status: number, body: unknown = { error: 'Health check unavailable' }) =>
    new Response(JSON.stringify(body), { status, headers: {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      ...(status === 405 ? { Allow: 'POST' } : {}),
    } });
  if (req.method !== 'POST') return reply(405);
  const auth = 'get' in req.headers && typeof req.headers.get === 'function'
    ? req.headers.get('authorization') : (req.headers as Record<string, unknown>).authorization;
  const match = typeof auth === 'string' && /^Bearer (\d{10})\.([a-f0-9]{64})$/.exec(auth);
  if (!match || Math.abs(Math.floor(Date.now() / 1000) - Number(match[1])) > 60) return reply(401);
  try {
    const value = secret();
    if (!value?.trim()) return reply(503);
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(value), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const signature = Uint8Array.from(match[2].match(/../g)!, byte => parseInt(byte, 16));
    const message = encoder.encode(`sayuna-health-v1\n${appId}\n${match[1]}`);
    if (!await crypto.subtle.verify('HMAC', key, signature, message)) return reply(401);
    const providers = await run();
    return reply(200, { appId, providers: (providers.length ? providers : [missing('Provider')])
      .map(({ name, status }) => ({ name, status })) });
  } catch {
    return reply(503);
  }
}
