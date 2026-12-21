import { getImageProviderConfig, getPexelsConfig, getTextProviderConfig } from '@/lib/env';
import { getAppStoreAuthConfig } from '@/lib/sessionAuth';
import { generationPrompt, missing, probe, providerHealth, type ProviderCheck } from './providerHealth';

export const maxDuration = 30;

function configured(key?: string): key is string {
  return Boolean(key?.trim() && key.trim() !== 'not-configured');
}

function checkText() {
  try {
    const { apiKey, baseUrl, model } = getTextProviderConfig();
    if (!configured(apiKey) || !model.trim()) return missing('Text');
    const limit = /^(gpt-5|o\d)/i.test(model) ? { max_completion_tokens: 192 } : { max_tokens: 96 };
    return probe('Text', `${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: generationPrompt('teaching slide title') }], ...limit }),
    }, 'chat');
  } catch {
    return missing('Text');
  }
}

function checkProviders() {
  const checks: (ProviderCheck | Promise<ProviderCheck>)[] = [checkText()];
  const pexels = getPexelsConfig().apiKey;
  let requirePexels = false;

  // Both sources can be selected per slide. Check credentials via metadata only.
  try {
    const { apiKey, baseUrl, model, source } = getImageProviderConfig();
    requirePexels = source === 'pexels';
    if (configured(apiKey) && model.trim()) {
      checks.push(probe('Image model', `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}`, {
        method: 'GET', cache: 'no-store', headers: { Authorization: `Bearer ${apiKey}` },
      }, data => typeof data === 'object' && data !== null && 'id' in data && data.id === model));
    } else if (configured(apiKey) || source === 'ai' || (source === 'auto' && !configured(pexels))) {
      checks.push(missing('Image model'));
    }
  } catch {
    checks.push(missing('Image model'));
  }
  if (configured(pexels)) {
    checks.push(probe('Pexels', 'https://api.pexels.com/v1/search?query=book&per_page=1', {
      method: 'GET', cache: 'no-store', headers: { Authorization: pexels },
    }, data => typeof data === 'object' && data !== null && 'photos' in data && Array.isArray(data.photos)));
  } else if (requirePexels) {
    checks.push(missing('Pexels'));
  }
  return Promise.all(checks);
}

export function POST(request: Request) {
  return providerHealth(request, 4, () => getAppStoreAuthConfig().sharedSecret, checkProviders);
}
