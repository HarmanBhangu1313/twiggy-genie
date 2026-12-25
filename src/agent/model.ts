import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';

export interface GenieModel { name: string; model: LanguageModel }

const DEFAULT = 'google:gemini-3.5-flash-lite';

function load(spec: string): GenieModel | null {
  const [provider, id] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)];
  const { GOOGLE_GENERATIVE_AI_API_KEY: google, OPENROUTER_API_KEY: openrouter } = process.env;
  if (provider === 'google' && google) return { name: id, model: createGoogleGenerativeAI({ apiKey: google })(id) };
  if (provider === 'openrouter' && openrouter) return { name: id, model: createOpenRouter({ apiKey: openrouter }).chat(id) };
  return null;
}

/** The main model, then the fallback. Models whose key is missing are left out. */
export const genieModels = (): GenieModel[] =>
  [process.env.GENIE_MODEL || DEFAULT, process.env.GENIE_FALLBACK_MODEL].filter((s): s is string => !!s).map(load).filter((m) => m !== null);
