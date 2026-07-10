import { deleteCollection as dbDeleteCollection, getAllCollections, getAllItems, putCollection, putItems } from "./db";
import type { Collection, IndexedItem } from "./types";

function hostname(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

export async function listCollections(): Promise<(Collection & { count: number })[]> {
  const [collections, items] = await Promise.all([getAllCollections(), getAllItems()]);
  return collections.map((c) => ({ ...c, count: membersOf(c, items).length }));
}

function membersOf(col: Collection, items: IndexedItem[]): IndexedItem[] {
  switch (col.kind) {
    case "category":
      return items.filter((i) => i.category === (col.rule ?? col.name));
    case "auto-domain":
      return items.filter((i) => hostname(i.url) === col.rule);
    case "manual": {
      const ids = new Set(col.itemIds ?? []);
      return items.filter((i) => ids.has(i.id));
    }
  }
}

export async function getCollectionItems(id: string): Promise<IndexedItem[]> {
  const collections = await getAllCollections();
  const col = collections.find((c) => c.id === id);
  if (!col) throw new Error(`Collection not found: ${id}`);
  return membersOf(col, await getAllItems());
}

export async function createCollection(
  name: string,
  kind: Collection["kind"],
  rule?: string,
): Promise<Collection> {
  const col: Collection = {
    id: `col:${crypto.randomUUID()}`,
    name,
    kind,
    rule: kind === "category" ? (rule ?? name) : rule,
    itemIds: kind === "manual" ? [] : undefined,
    pinned: false,
    createdAt: Date.now(),
  };
  await putCollection(col);
  return col;
}

/** Renaming a category collection rewrites `category` on its items. */
export async function renameCollection(id: string, name: string): Promise<void> {
  const collections = await getAllCollections();
  const col = collections.find((c) => c.id === id);
  if (!col) throw new Error(`Collection not found: ${id}`);

  if (col.kind === "category") {
    const oldCategory = col.rule ?? col.name;
    const items = (await getAllItems()).filter((i) => i.category === oldCategory);
    for (const item of items) item.category = name;
    await putItems(items);
    col.rule = name;
  }
  col.name = name;
  await putCollection(col);
}

export async function pinCollection(id: string, pinned: boolean): Promise<void> {
  const col = (await getAllCollections()).find((c) => c.id === id);
  if (!col) throw new Error(`Collection not found: ${id}`);
  col.pinned = pinned;
  await putCollection(col);
}

export async function removeCollection(id: string): Promise<void> {
  await dbDeleteCollection(id);
}

/** Pinned first, then name. Used by the side panel quick-list and dashboard. */
export function sortCollections<T extends Collection>(cols: T[]): T[] {
  return [...cols].sort((a, b) =>
    a.pinned === b.pinned ? a.name.localeCompare(b.name) : a.pinned ? -1 : 1,
  );
}
