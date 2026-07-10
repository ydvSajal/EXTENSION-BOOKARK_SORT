import type { IndexedItem, SearchResult } from "../types";

const RRF_K = 60;
const TOP_N = 15;
const RECENT_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Reciprocal Rank Fusion over ranked id lists, plus spec boosts.
 * Returns top 15 SearchResults sorted by score desc.
 */
export function fuseResults(
  lists: string[][],
  itemsById: Map<string, IndexedItem>,
  query: string,
): SearchResult[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    for (let rank = 0; rank < list.length; rank++) {
      const id = list[rank];
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1));
    }
  }

  const q = query.toLowerCase();
  const now = Date.now();
  const results: SearchResult[] = [];
  for (const [id, rrf] of scores) {
    const item = itemsById.get(id);
    if (!item) continue;
    let score = rrf;
    if (item.type === "memory") score += 0.02;
    if (item.title.toLowerCase().includes(q)) score += 0.03;
    if (now - item.createdAt < RECENT_MS) score += 0.01;
    results.push({ item, score });
  }
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, TOP_N);
}
