import { getAllCollections, getAllItems, putCollection, putItems } from "./db";
import { getChat } from "./providers/index";
import { getSettings } from "./settings";
import type { Collection, IndexedItem } from "./types";

const BATCH = 25;

const SYSTEM = `You are a bookmark librarian. For each bookmark you receive (title, url, folder), infer what the page is about from the title and the URL path segments. Respond ONLY with a JSON object: {"results":[{"id":"...","description":"one sentence, max 20 words","tags":["3-5 lowercase single-word tags"],"category":"one category name"}]}. Categories must come from the provided taxonomy list; if none fits, use "Other". No markdown, no commentary.`;

const RETRY_SUFFIX = `\nYour previous output was invalid JSON. Output only the JSON object.`;

export type EnrichReporter = (done: number, total: number) => void;

interface EnrichResult { id: string; description?: string; tags?: string[]; category?: string; }

function hostname(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

/** Bootstrap taxonomy on first run; afterwards taxonomy = category-collection names. */
async function ensureTaxonomy(items: IndexedItem[]): Promise<string[]> {
  const existing = (await getAllCollections()).filter((c) => c.kind === "category");
  if (existing.length > 0) return existing.map((c) => c.name);

  const chat = await getChat();
  const sample = [...items].sort(() => Math.random() - 0.5).slice(0, 100)
    .map((i) => `${i.title} (${hostname(i.url)})`);
  const raw = await chat.complete({
    prompt: `Here are ${sample.length} bookmark titles with hostnames. Propose 8-14 short category names that organize them. Respond ONLY with a JSON array of strings.\n${JSON.stringify(sample)}`,
    json: true,
    maxTokens: 512,
  });
  let names: string[];
  try {
    const parsed = JSON.parse(raw);
    names = Array.isArray(parsed) ? parsed : (Object.values(parsed).find(Array.isArray) as string[] | undefined) ?? [];
  } catch {
    names = [];
  }
  names = names.filter((n) => typeof n === "string" && n.trim()).slice(0, 14);
  if (names.length === 0) names = ["Other"];

  for (const name of names) {
    await putCollection(makeCategoryCollection(name));
  }
  return names;
}

function makeCategoryCollection(name: string): Collection {
  return { id: `col:${crypto.randomUUID()}`, name, kind: "category", rule: name, pinned: false, createdAt: Date.now() };
}

async function enrichBatch(
  batch: IndexedItem[],
  taxonomy: string[],
  chat: Awaited<ReturnType<typeof getChat>>,
): Promise<void> {
  const userPrompt = `Taxonomy: ${JSON.stringify(taxonomy)}\nBookmarks: ${JSON.stringify(
    batch.map((i) => ({ id: i.id, title: i.title, url: i.url, folder: i.folder })),
  )}`;

  let results: EnrichResult[] | null = null;
  for (let attempt = 0; attempt < 2 && !results; attempt++) {
    const raw = await chat.complete({
      system: SYSTEM,
      prompt: attempt === 0 ? userPrompt : userPrompt + RETRY_SUFFIX,
      json: true,
      maxTokens: 4096,
    });
    try {
      const parsed = JSON.parse(raw) as { results?: EnrichResult[] };
      if (Array.isArray(parsed.results)) results = parsed.results;
    } catch { /* retry once, then skip */ }
  }

  const now = Date.now();
  if (!results) {
    console.warn("[enrich] batch failed to parse twice — skipping", batch.map((i) => i.id));
    for (const item of batch) item.enrichedAt = now;
    await putItems(batch);
    return;
  }

  const byId = new Map(batch.map((i) => [i.id, i]));
  for (const r of results) {
    const item = byId.get(r.id);
    if (!item) continue;
    item.description = r.description;
    item.tags = r.tags;
    item.category = r.category && taxonomy.includes(r.category) ? r.category : "Other";
    item.enrichedAt = now;
  }
  // Items the model omitted are still marked done so the run terminates.
  for (const item of batch) item.enrichedAt = item.enrichedAt ?? now;
  await putItems(batch);
}

/**
 * Enrich all unenriched items in persisted batches — safe to resume if the
 * worker dies mid-run (next call picks up remaining unenriched items).
 */
export async function enrichAll(report?: EnrichReporter): Promise<void> {
  const settings = await getSettings();
  const items = await getAllItems();
  const pending = items.filter(
    (i) => i.enrichedAt === undefined &&
      !settings.enrichExcludeFolders.some((prefix) => i.folder?.startsWith(prefix)),
  );
  if (pending.length === 0) return;

  const taxonomy = await ensureTaxonomy(items);
  if (!taxonomy.includes("Other")) {
    await putCollection(makeCategoryCollection("Other"));
    taxonomy.push("Other");
  }

  const chat = await getChat();
  for (let i = 0; i < pending.length; i += BATCH) {
    await enrichBatch(pending.slice(i, i + BATCH), taxonomy, chat);
    report?.(Math.min(i + BATCH, pending.length), pending.length);
  }
}

export async function countUnenriched(): Promise<number> {
  const settings = await getSettings();
  const items = await getAllItems();
  return items.filter(
    (i) => i.enrichedAt === undefined &&
      !settings.enrichExcludeFolders.some((prefix) => i.folder?.startsWith(prefix)),
  ).length;
}
