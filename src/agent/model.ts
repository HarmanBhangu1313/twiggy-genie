import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModelV4, LanguageModelV4StreamResult } from '@ai-sdk/provider';

export interface GenieModel { name: string; model: LanguageModelV4 }

const DEFAULT = 'google:gemini-3.5-flash-lite';

function load(spec: string, googleKey?: string): GenieModel | null {
  const [provider, id] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)];
  const openrouter = process.env.OPENROUTER_API_KEY;
  if (provider === 'google' && googleKey) return { name: id, model: createGoogleGenerativeAI({ apiKey: googleKey })(id) };
  if (provider === 'openrouter' && openrouter) return { name: id, model: createOpenRouter({ apiKey: openrouter }).chat(id) };
  return null;
}

/** The main model, then the fallback. Models whose key is missing are left out. */
export function genieModels(): GenieModel[] {
  const { GENIE_MODEL, GENIE_FALLBACK_MODEL, GOOGLE_GENERATIVE_AI_API_KEY, Gemini_api_key, Gemini_FallBack_api_key } = process.env;
  const key = (GOOGLE_GENERATIVE_AI_API_KEY || Gemini_api_key)?.trim();
  const second = Gemini_FallBack_api_key?.trim();
  const fallback = GENIE_FALLBACK_MODEL || (second ? DEFAULT : '');
  return [load(GENIE_MODEL || DEFAULT, key), fallback ? load(fallback, second || key) : null].filter((m) => m !== null);
}

/**
 * One model that tries each in turn, for every single call. Switching between calls is safe:
 * tools that already ran are part of the conversation and do not run again.
 */
export function chain(models: GenieModel[], used: (name: string) => void): LanguageModelV4 {
  return {
    ...pick(models[0]!.model),
    async doGenerate(options) { return models[0]!.model.doGenerate(options); },
    async doStream(options): Promise<LanguageModelV4StreamResult> {
      for (const [i, { name, model }] of models.entries()) {
        try {
          const result = await model.doStream(options);
          used(name);
          return result;
        } catch (error) {
          if (i === models.length - 1 || options.abortSignal?.aborted) throw error;
          console.warn(`Model ${i + 1} (${name}) failed, trying the next:`, error instanceof Error ? error.message.slice(0, 200) : error);
        }
      }
      throw new Error('No model');
    },
  };
}
const pick = ({ specificationVersion, provider, modelId, supportedUrls }: LanguageModelV4) => ({ specificationVersion, provider, modelId, supportedUrls });
