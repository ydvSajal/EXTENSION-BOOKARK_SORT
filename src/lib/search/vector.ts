import type { IndexedItem } from "../types";

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/** Brute-force top-k item ids by cosine similarity. Fine ≤ 50k items. */
export function vectorTopK(items: IndexedItem[], queryVec: number[], k = 50): string[] {
  const scored: { id: string; score: number }[] = [];
  for (const item of items) {
    if (!item.embedding) continue;
    scored.push({ id: item.id, score: cosine(item.embedding, queryVec) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k).map((s) => s.id);
}
