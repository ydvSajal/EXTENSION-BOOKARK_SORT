import MiniSearch from "minisearch";
import { getAllItems } from "../db";
import type { IndexedItem } from "../types";

// MV3 workers die and restart — module state is a cache, IndexedDB is truth.
// Every search goes through ensureIndex() which lazily rebuilds.
let index: MiniSearch<IndexedItem> | null = null;

function createIndex(): MiniSearch<IndexedItem> {
  return new MiniSearch<IndexedItem>({
    fields: ["title", "description", "note", "tags", "folder", "host"],
    storeFields: ["id"],
    searchOptions: { boost: { title: 2, note: 2, tags: 1.5 }, prefix: true, fuzzy: 0.2 },
    extractField: (item, field) =>
      field === "tags" ? (item.tags ?? []).join(" ")
      : field === "host" ? safeHost(item.url)
      : ((item as any)[field] ?? ""), // any: MiniSearch's extractField is stringly-typed
  });
}

function safeHost(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

async function ensureIndex(): Promise<MiniSearch<IndexedItem>> {
  if (index) return index;
  const fresh = createIndex();
  fresh.addAll(await getAllItems());
  index = fresh;
  return fresh;
}

/** Call after any write to the items store. */
export function invalidateIndex(): void {
  index = null;
}

/** Top `limit` item ids in rank order. */
export async function keywordSearch(query: string, limit = 50): Promise<string[]> {
  const idx = await ensureIndex();
  return idx.search(query).slice(0, limit).map((r) => r.id as string);
}
