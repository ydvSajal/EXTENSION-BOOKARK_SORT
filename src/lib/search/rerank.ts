import { getChat } from "../providers/index";
import type { SearchResult } from "../types";

const SYSTEM = `Rank these saved bookmarks by relevance to the user's query. Respond ONLY with JSON: {"ranking":[{"id":"...","reason":"max 10 words"}]} listing AT MOST the 8 most relevant, best first. Omit irrelevant items.`;

/** Best-effort LLM re-rank. On any failure returns input order unchanged. */
export async function rerank(query: string, results: SearchResult[]): Promise<SearchResult[]> {
  try {
    const chat = await getChat();
    const payload = results.map((r) => ({
      id: r.item.id,
      title: r.item.title,
      description: r.item.description,
      note: r.item.note,
    }));
    const raw = await chat.complete({
      system: SYSTEM,
      prompt: `Query: ${query}\nBookmarks: ${JSON.stringify(payload)}`,
      json: true,
      maxTokens: 1024,
    });
    const parsed = JSON.parse(raw) as { ranking?: { id: string; reason?: string }[] };
    if (!Array.isArray(parsed.ranking)) return results;

    const byId = new Map(results.map((r) => [r.item.id, r]));
    const ranked: SearchResult[] = [];
    for (const entry of parsed.ranking) {
      const r = byId.get(entry.id);
      if (!r) continue;
      ranked.push({ ...r, reason: entry.reason });
      byId.delete(entry.id);
    }
    return [...ranked, ...byId.values()];
  } catch {
    return results; // re-rank never blocks results
  }
}
