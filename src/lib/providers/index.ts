import { getSettings } from "../settings";
import { GeminiProvider } from "./gemini";
import { OpenRouterProvider } from "./openrouter";
import { ChatProvider, EmbeddingProvider, isRetryable, ProviderError } from "./types";

export { ProviderError } from "./types";
export type { ChatProvider, EmbeddingProvider } from "./types";

const RETRY_DELAY_MS = 2000;

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!isRetryable(e)) throw e;
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    return fn();
  }
}

/** Gemini only; throws if no key. */
export async function getEmbedder(): Promise<EmbeddingProvider> {
  const s = await getSettings();
  if (!s.geminiKey) {
    throw new ProviderError("Gemini API key missing — add it in Settings for semantic search.");
  }
  const g = new GeminiProvider(s.geminiKey);
  return { embed: (texts) => withRetry(() => g.embed(texts)) };
}

/** OpenRouter if key set (falls through to Gemini on failure), else Gemini, else throw. */
export async function getChat(): Promise<ChatProvider> {
  const s = await getSettings();
  const gemini = s.geminiKey ? new GeminiProvider(s.geminiKey) : null;

  if (s.openrouterKey) {
    const or = new OpenRouterProvider(s.openrouterKey, s.chatModel);
    return {
      complete: async (opts) => {
        try {
          return await withRetry(() => or.complete(opts));
        } catch (e) {
          if (gemini) return withRetry(() => gemini.complete(opts));
          throw e;
        }
      },
    };
  }
  if (gemini) {
    return { complete: (opts) => withRetry(() => gemini.complete(opts)) };
  }
  throw new ProviderError("No API key configured — add an OpenRouter or Gemini key in Settings.");
}
