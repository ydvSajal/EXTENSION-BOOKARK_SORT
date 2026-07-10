export interface EmbeddingProvider {
  embed(texts: string[]): Promise<number[][]>;   // batches internally
}

export interface ChatProvider {
  /** Returns raw text. Caller parses JSON if needed. */
  complete(opts: { system?: string; prompt: string; json?: boolean; maxTokens?: number }): Promise<string>;
}

export class ProviderError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

/** True for statuses worth one retry (rate limit / server error). */
export function isRetryable(e: unknown): boolean {
  return e instanceof ProviderError && e.status !== undefined && (e.status === 429 || e.status >= 500);
}
