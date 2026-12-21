// Shared source in Sayuna-AI-Apps/scripts/providerHealth.ts. Keep the app copy in sync.
// Runs on Cloudflare Workers, Vercel Edge and Node. No caller-supplied URLs or prompts.
export type CheckDetail = 'invalid_key' | 'auth' | 'permission' | 'credits' | 'rate_limit' | 'model' | 'request'
  | 'endpoint' | 'network' | 'server' | 'blocked' | 'truncated' | 'wrong_output' | 'redirect';
export type ProviderCheck = {
  name: string;
  status: 'ok' | 'missing' | 'rejected' | 'quota' | 'timeout' | 'unavailable' | 'invalid' | 'unverified';
  detail?: CheckDetail;
  httpStatus?: number;
  generated?: true;
  retried?: true;
};

type HealthRequest = { method?: string; headers: Headers | Record<string, string | string[] | undefined> };
type Format = 'chat' | 'gemini' | 'anthropic' | ((json: unknown) => boolean);
type Part = { text?: string; thought?: boolean; type?: string };
type Answer = {
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  content?: Part[];
  stop_reason?: string;
  error?: unknown;
};

export function missing(name: string): ProviderCheck {
  return { name, status: 'missing' };
}

// Use a fixed synthetic classroom task. The expected answer is never in the request.
export function generationPrompt(task: string): string {
  return 'Write one short ' + task + ' about adding 2 and 3. Return only a JSON object with "text" (one sentence) and "answer" (the numeric sum).';
}

export function validGeneration(value: unknown): boolean {
  const item = value as { text?: unknown; answer?: unknown } | null;
  return typeof item?.text === 'string' && item.text.trim().length >= 4 && item.answer === 5;
}

export function checkText(name: string, text?: string, validate = validGeneration): ProviderCheck {
  if (!text?.trim()) return { name, status: 'invalid' };
  try {
    const json: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    if (validate(json)) return { name, status: 'ok', generated: true };
  } catch { /* Never return raw output or parser errors. */ }
  return { name, status: 'invalid', detail: 'wrong_output' };
}

// Only return fixed labels. Some gateways report invalid keys as 400 or exhausted credit as 429.
export function classifyFailure(name: string, httpStatus: number, body?: unknown): ProviderCheck {
  const error = (body as Answer | null)?.error ?? body;
  const info = JSON.stringify(error ?? '').slice(0, 4096).toLowerCase();
  const fail = (status: ProviderCheck['status'], detail: CheckDetail): ProviderCheck =>
    ({ name, status, detail, httpStatus });
  if (httpStatus >= 300 && httpStatus < 400) return fail('unavailable', 'redirect');
  if (httpStatus === 408 || httpStatus === 504) return { name, status: 'timeout', httpStatus };
  if (httpStatus >= 500) return fail('unavailable', 'server');
  if (/invalid_api_key|api_key_invalid|api key (?:is )?not valid|incorrect api key|invalid api key|api key expired/.test(info)) return fail('rejected', 'invalid_key');
  if (httpStatus === 402 || /insufficient_quota|insufficient (?:balance|credits|funds)|credit balance is too low|billing_hard_limit/.test(info)) return fail('quota', 'credits');
  if (/model_(?:not_found|decommissioned|permission|terms|not_supported)|model[^"]{0,100}(?:not found|does not exist|not supported|no access|not available|deprecated)/.test(info)) return fail('unavailable', 'model');
  if (httpStatus === 401) return fail('rejected', 'auth');
  if (httpStatus === 403) return fail('rejected', 'permission');
  if (httpStatus === 429) return fail('quota', 'rate_limit');
  return fail('unavailable', httpStatus === 404 || httpStatus === 405 ? 'endpoint' : 'request');
}

// Retry only this profile, never its working siblings. Two attempts fit the app's 25s deadline.
export async function withRetry(attempt: (previous?: ProviderCheck) => Promise<ProviderCheck>): Promise<ProviderCheck> {
  const first = await attempt();
  if (first.status !== 'timeout' && first.detail !== 'network' && first.detail !== 'truncated'
      && ![500, 502, 503, 529].includes(first.httpStatus ?? 0)) return first;
  await new Promise(resolve => setTimeout(resolve, 300));
  return { ...await attempt(first), retried: true };
}

function readAnswer(name: string, body: Answer | null, format: Format, validate?: typeof validGeneration): ProviderCheck {
  if (typeof format === 'function') return { name, status: format(body) ? 'ok' : 'invalid' };
  const choice = body?.choices?.[0];
  const candidate = body?.candidates?.[0];
  const stop = choice?.finish_reason ?? candidate?.finishReason ?? body?.stop_reason;
  if (body?.promptFeedback?.blockReason || /^(safety|content_filter|blocked|refusal|prohibited_content)$/i.test(stop ?? '')) {
    return { name, status: 'invalid', detail: 'blocked' };
  }
  const parts = format === 'gemini' ? candidate?.content?.parts : body?.content;
  const text = format === 'chat' ? choice?.message?.content : Array.isArray(parts)
    ? parts.filter(p => !p?.thought && (!p?.type || p.type === 'text')).map(p => p?.text).join('') : '';
  const result = checkText(name, typeof text === 'string' ? text : '', validate);
  if (result.status !== 'ok' && /^(length|max_tokens)$/i.test(stop ?? '')) return { name, status: 'invalid', detail: 'truncated' };
  return result;
}

export async function probe(name: string, url: string, init: RequestInit, format: Format, validate?: typeof validGeneration): Promise<ProviderCheck> {
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password) return missing(name);
  } catch { return missing(name); }
  return withRetry(async retry => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), retry ? 9_000 : 12_000);
    try {
      // Increase a synthetic output budget only if reasoning consumed the first one.
      let body = init.body;
      if (retry?.detail === 'truncated' && typeof body === 'string') {
        const request = JSON.parse(body);
        const settings = request.generationConfig ?? request;
        for (const field of ['max_tokens', 'max_completion_tokens', 'maxOutputTokens']) {
          if (typeof settings[field] === 'number' && settings[field] >= 96) settings[field] = Math.min(384, settings[field] * 3);
        }
        body = JSON.stringify(request);
      }
      const response = await fetch(url, { ...init, redirect: 'error', body, signal: controller.signal });
      const data = await response.json().catch(() => null) as Answer | null;
      if (controller.signal.aborted) return { name, status: 'timeout' };
      if (!response.ok) return classifyFailure(name, response.status, data);
      if (data?.error) return classifyFailure(name, response.status, data);
      return readAnswer(name, data, format, validate);
    } catch {
      return controller.signal.aborted ? { name, status: 'timeout' } : { name, status: 'unavailable', detail: 'network' };
    } finally {
      clearTimeout(timer);
    }
  });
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
      .map(({ name, status, detail, httpStatus, generated, retried }) =>
        ({ name, status, detail, httpStatus, generated, retried })) });
  } catch {
    return reply(503);
  }
}
