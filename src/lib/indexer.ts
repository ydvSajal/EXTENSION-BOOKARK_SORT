import { deleteItem, getAllItems, putItems } from "./db";
import { getEmbedder, ProviderError } from "./providers/index";
import type { IndexedItem } from "./types";

const EMBED_BATCH = 50;

export type ProgressReporter = (phase: "scanning" | "embedding", done: number, total: number) => void;

function hostname(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

export function buildEmbedText(item: IndexedItem): string {
  return [item.title, item.description, item.tags?.join(" "), item.folder, item.note, hostname(item.url)]
    .filter(Boolean)
    .join(" — ");
}

interface FlatBookmark { chromeId: string; title: string; url: string; folderPath: string; dateAdded: number; }

function flattenTree(nodes: chrome.bookmarks.BookmarkTreeNode[], path: string[] = []): FlatBookmark[] {
  const out: FlatBookmark[] = [];
  for (const node of nodes) {
    if (node.url) {
      if (node.url.startsWith("javascript:") || node.url.startsWith("chrome://")) continue;
      out.push({
        chromeId: node.id,
        title: node.title || node.url,
        url: node.url,
        folderPath: path.join(" / "),
        dateAdded: node.dateAdded ?? Date.now(),
      });
    }
    if (node.children) {
      // Skip synthetic root titles (root node id "0" has empty title)
      const nextPath = node.title ? [...path, node.title] : path;
      out.push(...flattenTree(node.children, nextPath));
    }
  }
  return out;
}

/** Scan Chrome bookmarks (read-only) and diff into the items store. */
export async function syncBookmarks(): Promise<void> {
  const tree = await chrome.bookmarks.getTree();
  const flat = flattenTree(tree);
  const existing = await getAllItems();
  const existingBm = new Map(existing.filter((i) => i.id.startsWith("bm:")).map((i) => [i.id, i]));

  const seen = new Set<string>();
  const upserts: IndexedItem[] = [];
  for (const b of flat) {
    const id = `bm:${b.chromeId}`;
    seen.add(id);
    const prev = existingBm.get(id);
    if (prev && prev.title === b.title && prev.url === b.url && prev.folder === b.folderPath) continue;
    upserts.push({
      ...prev,
      id,
      type: "bookmark",
      title: b.title,
      url: b.url,
      folder: b.folderPath || undefined,
      createdAt: prev?.createdAt ?? b.dateAdded,
      embedding: undefined,
      embeddedText: undefined,
    });
  }
  await putItems(upserts);
  for (const [id] of existingBm) {
    if (!seen.has(id)) await deleteItem(id);
  }
}

/**
 * Embed every item whose embedding is missing or stale.
 * Returns true if anything was embedded. Throws ProviderError only for
 * non-key failures; a missing Gemini key silently no-ops (keyword-only mode).
 */
export async function embedPending(report?: ProgressReporter): Promise<boolean> {
  const items = await getAllItems();
  const pending = items.filter((i) => i.embedding === undefined || i.embeddedText !== buildEmbedText(i));
  if (pending.length === 0) return false;

  let embedder;
  try {
    embedder = await getEmbedder();
  } catch (e) {
    if (e instanceof ProviderError) return false; // no key — degrade gracefully
    throw e;
  }

  for (let i = 0; i < pending.length; i += EMBED_BATCH) {
    const batch = pending.slice(i, i + EMBED_BATCH);
    const texts = batch.map(buildEmbedText);
    const vectors = await embedder.embed(texts);
    for (let j = 0; j < batch.length; j++) {
      batch[j].embedding = vectors[j];
      batch[j].embeddedText = texts[j];
    }
    await putItems(batch);
    report?.("embedding", Math.min(i + EMBED_BATCH, pending.length), pending.length);
  }
  return true;
}

// ---------------- HTML import ----------------

// DECISION: DOMParser is unavailable in an MV3 service worker, so the Netscape
// bookmarks format is parsed with a tag scanner here. The format is rigid
// (<DT><H3> folders, <DT><A> links, </DL> closes a folder) so this is reliable
// for Chrome/Firefox exports.

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

export interface ParsedImport { title: string; url: string; createdAt: number; folder?: string; }

export function parseBookmarksHtml(html: string): ParsedImport[] {
  const out: ParsedImport[] = [];
  const stack: string[] = [];
  const re = /<DT><H3[^>]*>([\s\S]*?)<\/H3>|<DT><A\s+([^>]*)>([\s\S]*?)<\/A>|<\/DL>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m[0].toUpperCase() === "</DL>") {
      stack.pop();
    } else if (m[1] !== undefined) {
      stack.push(decodeEntities(m[1].trim()));
    } else {
      const attrs = m[2];
      const href = /HREF="([^"]*)"/i.exec(attrs)?.[1];
      if (!href || href.startsWith("javascript:") || href.startsWith("chrome://")) continue;
      const addDate = /ADD_DATE="(\d+)"/i.exec(attrs)?.[1];
      out.push({
        title: decodeEntities(m[3].trim()) || href,
        url: decodeEntities(href),
        createdAt: addDate ? Number(addDate) * 1000 : Date.now(),
        folder: stack.length ? stack.join(" / ") : undefined,
      });
    }
  }
  return out;
}

export async function importHtml(html: string): Promise<{ imported: number; skipped: number }> {
  const parsed = parseBookmarksHtml(html);
  const existing = await getAllItems();
  const knownUrls = new Set(existing.map((i) => i.url));

  const fresh: IndexedItem[] = [];
  let skipped = 0;
  for (const p of parsed) {
    if (knownUrls.has(p.url)) { skipped++; continue; }
    knownUrls.add(p.url);
    fresh.push({
      id: `imp:${crypto.randomUUID()}`,
      type: "imported",
      title: p.title,
      url: p.url,
      folder: p.folder,
      createdAt: p.createdAt,
    });
  }
  await putItems(fresh);
  return { imported: fresh.length, skipped };
}
