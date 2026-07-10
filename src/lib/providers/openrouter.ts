import { ChatProvider, ProviderError } from "./types";

export class OpenRouterProvider implements ChatProvider {
  constructor(private key: string, private model: string) {}

  async complete(opts: { system?: string; prompt: string; json?: boolean; maxTokens?: number }): Promise<string> {
    const messages: { role: string; content: string }[] = [];
    if (opts.system) messages.push({ role: "system", content: opts.system });
    messages.push({ role: "user", content: opts.prompt });

    let res: Response;
    try {
      res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.key}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "chrome-extension://bookmark-brain",
          "X-Title": "Bookmark Brain",
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
          ...(opts.json ? { response_format: { type: "json_object" } } : {}),
        }),
      });
    } catch {
      throw new ProviderError("OpenRouter unreachable (network error). Check your connection.");
    }
    if (!res.ok) {
      const hint =
        res.status === 401 ? " Check your OpenRouter key in Settings."
        : res.status === 404 ? ` Model "${this.model}" not found — check the chat model in Settings.`
        : "";
      throw new ProviderError(`OpenRouter request failed (${res.status}).${hint}`, res.status);
    }
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== "string") throw new ProviderError("OpenRouter returned an empty completion.");
    return text;
  }
}
