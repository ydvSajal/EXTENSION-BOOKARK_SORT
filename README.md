# Bookmark Brain

Semantic search over your Chrome bookmarks, plus short "memories" you write about any tab.

Your bookmarks are **read-only** — the extension never creates, moves, edits, or deletes anything in
Chrome's bookmark tree. It builds its own local index alongside them.

## Install (unpacked)

```bash
npm install
npm run build          # → dist/
```

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select the `dist/` folder
4. Pin the extension. `Ctrl+Shift+K` (`Cmd+Shift+K` on macOS) opens the popup.

First launch scans your bookmark tree. Keyword search works immediately, with no API key.

## API keys

Both are optional and bring-your-own. Keys are typed into **Settings** in the dashboard and stored in
`chrome.storage.local` — never bundled, never sent anywhere except the provider they belong to.

| Key | Get it at | Unlocks | Required? |
|---|---|---|---|
| Gemini | https://aistudio.google.com/apikey | Semantic (vector) search, enrichment, categories | For anything beyond keyword search |
| OpenRouter | https://openrouter.ai/keys | Preferred chat provider for enrichment & re-rank | No — Gemini is the fallback |

Without a Gemini key the extension degrades to keyword-only search and shows a banner saying so.
Nothing hard-fails.

On OpenRouter, set **Chat model** in Settings to a `:free`-suffixed model id (e.g.
`nvidia/nemotron-3-ultra-550b-a55b:free`) — check https://openrouter.ai/models for
the current free roster, it rotates. A paid model id on a zero-credit account
fails every call with a 402.

## Architecture

```
 Chrome bookmarks ──(read-only listeners + getTree)──┐
                                                     ▼
  popup.ts ─┐                            ┌──────────────────────┐
 sidepanel ─┼── chrome.runtime message ─▶│  background.ts       │
 dashboard ─┘         (the only          │  service worker      │
      │                write path)       └──────────┬───────────┘
      │                                             │
      │                            ┌────────────────┼────────────────┐
      │                            ▼                ▼                ▼
      │                     indexer.ts        enrich.ts        search/
      │                     scan · diff       taxonomy         keyword (MiniSearch, BM25)
      │                     embed batches     descriptions     vector  (cosine over embeddings)
      │                                       tags · category  fuse    (Reciprocal Rank Fusion)
      │                            │                │          rerank  (LLM, optional)
      │                            │                │          expand  (0-result rescue)
      │                            └────────┬───────┘                │
      │                                     ▼                        │
      │                              lib/providers/  ◀───────────────┘
      │                              Gemini · OpenRouter
      │                              (the ONLY place fetch() lives)
      │                                     │
      └────────── direct read ──────▶  IndexedDB "bookmark-brain"
                  (avoids sending 768-float      items · collections
                   embeddings over messaging)
```

Search is hybrid: a BM25 keyword list and a cosine-similarity vector list are fused with Reciprocal
Rank Fusion (k=60), then nudged by small boosts (memories, exact title hits, recency). If the top
result still scores near zero, the query is rewritten into alternatives and re-run.

**Writes go through the service worker** so it can invalidate the in-memory MiniSearch index. UI pages
read IndexedDB directly, because the worker is the only thing allowed to mutate it.

## Cost

Everything except embeddings and enrichment is free and local.

- **Embeddings** (`gemini-embedding-001`): one call per 100 items, once. Re-embeds only when an item's
  text changes. Free tier covers a typical library comfortably.
- **Enrichment** (`Enrich all`): one chat call per 25 items. 2,000 bookmarks ≈ 80 calls. The button
  shows the estimate before you confirm. Resumable — if the worker dies mid-run, an alarm finishes it.
- **Re-rank** (off by default): one chat call *per search*. Turn it on only if you want ranked reasons.

## Development

```bash
npm run typecheck                     # tsc --noEmit, strict
npm run build                         # esbuild → dist/

npx esbuild test_core.ts --bundle --format=esm --outfile=.test_core.mjs && node .test_core.mjs
```

`test_core.ts` covers the pure logic worth breaking: the Netscape bookmarks parser, RRF fusion math,
grid filter/sort, and collection ordering.

Reload the extension in `chrome://extensions` after each build. If the worker looks stuck, inspect it
via the "service worker" link on the extension card.
