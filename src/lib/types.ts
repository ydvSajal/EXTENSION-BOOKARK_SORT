export type ItemType = "bookmark" | "memory" | "imported";

export interface IndexedItem {
  id: string;                 // "bm:<chromeId>" | "mem:<uuid>" | "imp:<uuid>"
  type: ItemType;
  title: string;
  url: string;
  note?: string;              // memories only — user-written context
  folder?: string;            // Chrome folder path "Dev / ESP32" (bookmarks/imported)
  createdAt: number;          // epoch ms

  // enrichment — all optional until enriched
  description?: string;       // AI 1-liner
  tags?: string[];            // 3–5 lowercase tags
  category?: string;          // one from the taxonomy
  enrichedAt?: number;

  // search
  embedding?: number[];       // 768-dim (Gemini text-embedding-004)
  embeddedText?: string;      // exact text that was embedded (for staleness check)
}

export interface Collection {
  id: string;                 // "col:<uuid>"
  name: string;
  kind: "category" | "manual" | "auto-domain";
  rule?: string;              // category name or domain for auto kinds
  itemIds?: string[];         // manual kind only
  pinned: boolean;
  createdAt: number;
}

export interface SearchResult { item: IndexedItem; score: number; reason?: string; }

export type IndexPhase = "idle" | "scanning" | "embedding" | "enriching" | "ready" | "error";
export interface Status { phase: IndexPhase; done: number; total: number; itemCount: number; error?: string; }

export type SearchMode = "hybrid" | "keyword-only" | "expanded";

export type Msg =
  | { type: "SEARCH"; query: string }                          // -> {ok, results: SearchResult[], mode: SearchMode}
  | { type: "SAVE_MEMORY"; note: string; url: string; title: string }
  | { type: "DELETE_ITEM"; id: string }                        // memories/imported only — refuse for "bm:" ids
  | { type: "GET_STATUS" }
  | { type: "REINDEX" }
  | { type: "ENRICH_ALL" }
  | { type: "IMPORT_HTML"; html: string }                      // -> {ok, imported, skipped}
  | { type: "LIST_COLLECTIONS" } | { type: "GET_COLLECTION_ITEMS"; id: string }
  | { type: "CREATE_COLLECTION"; name: string; kind: Collection["kind"]; rule?: string }
  | { type: "RENAME_COLLECTION"; id: string; name: string } | { type: "DELETE_COLLECTION"; id: string }
  | { type: "PIN_COLLECTION"; id: string; pinned: boolean }    // DECISION: §10.4/§10.5 need pinned-first ordering
  | { type: "RECATEGORIZE"; itemId: string; category: string }
  | { type: "TEST_PROVIDER"; provider: "gemini" | "openrouter" }
  | { type: "WIPE_INDEX" }
  | ({ type: "INDEX_PROGRESS" } & Status);                     // broadcast only

export interface OkResponse { ok: true; [k: string]: unknown; }
export interface ErrResponse { ok: false; error: string; }
export type MsgResponse = OkResponse | ErrResponse;

/** Typed helper for UI code. T is the success shape; errors are always ErrResponse. */
export function sendMsg<T extends { ok: true } = OkResponse>(msg: Msg): Promise<T | ErrResponse> {
  return chrome.runtime.sendMessage(msg);
}
