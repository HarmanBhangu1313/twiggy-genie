import { afterEach, expect, it, vi } from 'vitest';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { chain, genieModels } from '@/agent/model';

const only = (env: Record<string, string>) => {
  for (const name of ['GENIE_MODEL', 'GENIE_FALLBACK_MODEL', 'GOOGLE_GENERATIVE_AI_API_KEY', 'Gemini_api_key', 'Gemini_FallBack_api_key', 'OPENROUTER_API_KEY']) vi.stubEnv(name, env[name] ?? '');
  return genieModels().map((m) => m.name);
};
afterEach(() => vi.unstubAllEnvs());

it('uses whichever model keys are set', () => {
  expect(only({})).toEqual([]);
  expect(only({ GOOGLE_GENERATIVE_AI_API_KEY: 'a' })).toHaveLength(1);
  expect(only({ Gemini_api_key: 'a' })).toHaveLength(1);
  expect(only({ Gemini_api_key: 'a', Gemini_FallBack_api_key: 'b' })).toHaveLength(2);
  expect(only({ Gemini_FallBack_api_key: 'b' })).toHaveLength(1);
});

it('moves to the second model when a call fails, without losing the reply', async () => {
  const bad = new MockLanguageModelV4({ doStream: async () => { throw new Error('429'); } });
  const good = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: [] }) }) });
  let used = '';
  await chain([{ name: 'a', model: bad }, { name: 'b', model: good }], (n) => { used = n; }).doStream({ prompt: [] });
  expect(used).toBe('b');
  await expect(chain([{ name: 'a', model: bad }], () => {}).doStream({ prompt: [] })).rejects.toThrow('429');
});
