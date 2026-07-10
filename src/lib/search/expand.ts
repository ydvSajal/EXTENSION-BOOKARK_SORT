import { getChat } from "../providers/index";
import type { IndexedItem, SearchResult } from "../types";
import { fuseResults } from "./fuse";
import { keywordSearch } from "./keyword";

/**
 * Zero-result rescue: rewrite the query 4 ways, keyword-search each, RRF-fuse.
 * Returns null if expansion fails or produces nothing (caller keeps original results).
 */
export async function expandSearch(
  query: string,
  itemsById: Map<string, IndexedItem>,
): Promise<SearchResult[] | null> {
  try {
    const chat = await getChat();
    const raw = await chat.complete({
      prompt: `Rewrite this bookmark search query into 4 alternative keyword phrasings, synonyms and related technical terms included. JSON: {"queries":["...","...","...","..."]}\nQuery: ${query}`,
      json: true,
      maxTokens: 256,
    });
    const parsed = JSON.parse(raw) as { queries?: string[] };
    if (!Array.isArray(parsed.queries) || parsed.queries.length === 0) return null;

    const lists = await Promise.all(parsed.queries.map((q) => keywordSearch(q)));
    const fused = fuseResults(lists, itemsById, query);
    return fused.length > 0 ? fused : null;
  } catch {
    return null;
  }
}
