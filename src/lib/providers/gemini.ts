import { ChatProvider, EmbeddingProvider, ProviderError } from "./types";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
// DECISION: text-embedding-004 was deprecated 2026-01-14; gemini-2.0-flash's
// generateContent endpoint was superseded by the Interactions API. Updated to
// the current models/endpoints (gemini-embedding-001, POST /v1beta/interactions).
const EMBED_MODEL = "gemini-embedding-001";
const CHAT_MODEL = "gemini-3.5-flash";
const EMBED_DIM = 768;
const EMBED_CHUNK = 100; // API max per batchEmbedContents request

interface EmbedResponse { embeddings?: { values: number[] }[]; }
interface InteractionResponse { steps?: { content?: { text?: string }[] }[]; }
interface InteractionBody {
  model: string;
  input: string;
  system_instruction?: string;
  generation_config: { max_output_tokens?: number };
  response_format?: { type: "text"; mime_type: "application/json" };
}

export class GeminiProvider implements EmbeddingProvider, ChatProvider {
  constructor(private key: string) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.key },
        body: JSON.stringify(body),
      });
    } catch {
      throw new ProviderError(`Gemini unreachable (network error). Check your connection.`);
    }
    if (!res.ok) {
      const hint = res.status === 400 || res.status === 403 ? " Check your Gemini key in Settings." : "";
      throw new ProviderError(`Gemini request failed (${res.status}).${hint}`, res.status);
    }
    return res.json() as Promise<T>;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_CHUNK) {
      const chunk = texts.slice(i, i + EMBED_CHUNK);
      const resp = await this.post<EmbedResponse>(`models/${EMBED_MODEL}:batchEmbedContents`, {
        requests: chunk.map((text) => ({
          model: `models/${EMBED_MODEL}`,
          content: { parts: [{ text }] },
          embedContentConfig: { outputDimensionality: EMBED_DIM },
        })),
      });
      const vectors = resp.embeddings?.map((e) => e.values);
      if (!vectors || vectors.length !== chunk.length) {
        throw new ProviderError("Gemini returned an unexpected embedding response.");
      }
      out.push(...vectors);
    }
    return out;
  }

  async complete(opts: { system?: string; prompt: string; json?: boolean; maxTokens?: number }): Promise<string> {
    const body: InteractionBody = {
      model: CHAT_MODEL,
      input: opts.prompt,
      generation_config: opts.maxTokens ? { max_output_tokens: opts.maxTokens } : {},
    };
    if (opts.system) body.system_instruction = opts.system;
    if (opts.json) body.response_format = { type: "text", mime_type: "application/json" };
    const resp = await this.post<InteractionResponse>("interactions", body);
    const text = resp.steps?.[0]?.content?.[0]?.text;
    if (typeof text !== "string") throw new ProviderError("Gemini returned an empty completion.");
    return text;
  }
}
