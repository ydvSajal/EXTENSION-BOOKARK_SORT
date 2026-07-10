import {
  createCollection, getCollectionItems, listCollections, pinCollection, removeCollection, renameCollection,
} from "./lib/collections";
import { clearAll, countItems, deleteItem, getAllItems, getItem, putItem } from "./lib/db";
import { countUnenriched, enrichAll } from "./lib/enrich";
import { embedPending, importHtml, syncBookmarks } from "./lib/indexer";
import { getChat, getEmbedder, ProviderError } from "./lib/providers/index";
import { getSettings } from "./lib/settings";
import { expandSearch } from "./lib/search/expand";
import { fuseResults } from "./lib/search/fuse";
import { invalidateIndex, keywordSearch } from "./lib/search/keyword";
import { rerank } from "./lib/search/rerank";
import { vectorTopK } from "./lib/search/vector";
import type { IndexedItem, Msg, MsgResponse, SearchMode, SearchResult, Status } from "./lib/types";

// ---------------- status ----------------
// Module state is a cache only (MV3 worker restarts); GET_STATUS recomputes itemCount.
let status: Status = { phase: "idle", done: 0, total: 0, itemCount: 0 };

function broadcast(patch: Partial<Status>): void {
  status = { ...status, ...patch };
  chrome.runtime.sendMessage({ type: "INDEX_PROGRESS", ...status }).catch(() => {
    /* no UI open — fine */
  });
}

// ---------------- indexing orchestration ----------------

let syncRunning = false;

async function fullSync(): Promise<void> {
  if (syncRunning) return;
  syncRunning = true;
  try {
    broadcast({ phase: "scanning", done: 0, total: 0 });
    await syncBookmarks();
    invalidateIndex();
    broadcast({ itemCount: await countItems() });
    await embedPending((_, done, total) => broadcast({ phase: "embedding", done, total }));
    invalidateIndex();
    broadcast({ phase: "ready", itemCount: await countItems(), error: undefined });
  } catch (e) {
    broadcast({ phase: "error", error: e instanceof Error ? e.message : String(e) });
  } finally {
    syncRunning = false;
  }
}

let enrichRunning = false;

async function runEnrichment(): Promise<void> {
  if (enrichRunning) return;
  enrichRunning = true;
  // Alarm resumes the run if the worker dies mid-way (MV3 trap #3).
  chrome.alarms.create("resume", { delayInMinutes: 1 });
  try {
    broadcast({ phase: "enriching", done: 0, total: await countUnenriched() });
    await enrichAll((done, total) => broadcast({ phase: "enriching", done, total }));
    await fullSync(); // re-embed items whose embed text changed
    chrome.alarms.clear("resume");
  } catch (e) {
    broadcast({ phase: "error", error: e instanceof Error ? e.message : String(e) });
    chrome.alarms.clear("resume"); // a key/config error won't fix itself — don't loop
  } finally {
    enrichRunning = false;
  }
}

chrome.runtime.onInstalled.addListener(() => { void fullSync(); });
chrome.runtime.onStartup.addListener(() => { void fullSync(); });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "resume") return;
  void countUnenriched().then((n) => {
    if (n > 0 && !enrichRunning) void runEnrichment();
    else chrome.alarms.clear("resume");
  });
});

// Bookmark change events, debounced 2000ms. Read-only: listeners only.
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSync(): void {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => void fullSync(), 2000);
}
chrome.bookmarks.onCreated.addListener(scheduleSync);
chrome.bookmarks.onRemoved.addListener(scheduleSync);
chrome.bookmarks.onChanged.addListener(scheduleSync);
chrome.bookmarks.onMoved.addListener(scheduleSync);

// ---------------- search ----------------

async function handleSearch(query: string): Promise<{ results: SearchResult[]; mode: SearchMode }> {
  const items = await getAllItems();
  const itemsById = new Map(items.map((i) => [i.id, i]));

  const lists: string[][] = [await keywordSearch(query)];
  let mode: SearchMode = "keyword-only";
  try {
    const embedder = await getEmbedder();
    const [queryVec] = await embedder.embed([query]);
    lists.push(vectorTopK(items, queryVec, 50));
    mode = "hybrid";
  } catch {
    // No/failing Gemini key — keyword-only, never hard-fail (spec §9.2).
  }

  let results = fuseResults(lists, itemsById, query);

  if ((results[0]?.score ?? 0) < 0.02) {
    const expanded = await expandSearch(query, itemsById).catch(() => null);
    if (expanded) { results = expanded; mode = "expanded"; }
  }

  const settings = await getSettings();
  if (settings.rerankEnabled && results.length > 0) {
    results = await rerank(query, results);
  }
  return { results, mode };
}

// ---------------- memories ----------------

async function saveMemory(note: string, url: string, title: string): Promise<IndexedItem> {
  const item: IndexedItem = {
    id: `mem:${crypto.randomUUID()}`,
    type: "memory",
    title,
    url,
    note,
    createdAt: Date.now(),
  };
  await putItem(item);
  invalidateIndex();
  // Best-effort immediate embed so the memory is semantically findable fast.
  embedPending().then(() => invalidateIndex()).catch(() => {});
  return item;
}

// ---------------- message router ----------------

async function handle(msg: Msg): Promise<MsgResponse> {
  switch (msg.type) {
    case "SEARCH": {
      const { results, mode } = await handleSearch(msg.query);
      return { ok: true, results, mode };
    }
    case "SAVE_MEMORY": {
      const item = await saveMemory(msg.note, msg.url, msg.title);
      return { ok: true, item };
    }
    case "DELETE_ITEM": {
      if (msg.id.startsWith("bm:")) {
        return { ok: false, error: "Chrome bookmarks are read-only here — delete it in Chrome's bookmark manager." };
      }
      await deleteItem(msg.id);
      invalidateIndex();
      return { ok: true };
    }
    case "GET_STATUS": {
      status.itemCount = await countItems();
      return { ok: true, ...status };
    }
    case "REINDEX": {
      void fullSync();
      return { ok: true };
    }
    case "ENRICH_ALL": {
      void runEnrichment();
      return { ok: true };
    }
    case "IMPORT_HTML": {
      const { imported, skipped } = await importHtml(msg.html);
      invalidateIndex();
      void fullSync(); // embeds the fresh imports
      return { ok: true, imported, skipped };
    }
    case "LIST_COLLECTIONS":
      return { ok: true, collections: await listCollections() };
    case "GET_COLLECTION_ITEMS":
      return { ok: true, items: await getCollectionItems(msg.id) };
    case "CREATE_COLLECTION":
      return { ok: true, collection: await createCollection(msg.name, msg.kind, msg.rule) };
    case "RENAME_COLLECTION":
      await renameCollection(msg.id, msg.name);
      invalidateIndex();
      return { ok: true };
    case "DELETE_COLLECTION":
      await removeCollection(msg.id);
      return { ok: true };
    case "PIN_COLLECTION":
      await pinCollection(msg.id, msg.pinned);
      return { ok: true };
    case "RECATEGORIZE": {
      const item = await getItem(msg.itemId);
      if (!item) return { ok: false, error: `Item not found: ${msg.itemId}` };
      item.category = msg.category;
      await putItem(item);
      invalidateIndex();
      return { ok: true };
    }
    case "TEST_PROVIDER": {
      if (msg.provider === "gemini") {
        const settings = await getSettings();
        if (!settings.geminiKey) return { ok: false, error: "No Gemini key entered." };
        await (await getEmbedder()).embed(["ping"]);
      } else {
        const settings = await getSettings();
        if (!settings.openrouterKey) return { ok: false, error: "No OpenRouter key entered." };
        await (await getChat()).complete({ prompt: "ping", maxTokens: 5 });
      }
      return { ok: true };
    }
    case "WIPE_INDEX": {
      await clearAll();
      invalidateIndex();
      broadcast({ phase: "idle", done: 0, total: 0, itemCount: 0 });
      return { ok: true };
    }
    case "INDEX_PROGRESS":
      return { ok: true }; // broadcast-only; ignore if echoed back
    default:
      return { ok: false, error: "unknown message" };
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, _sender, sendResponse) => {
  handle(msg)
    .then(sendResponse)
    .catch((e: unknown) => {
      const error = e instanceof ProviderError ? e.message : e instanceof Error ? e.message : String(e);
      sendResponse({ ok: false, error });
    });
  return true; // async response (MV3 trap #2)
});
