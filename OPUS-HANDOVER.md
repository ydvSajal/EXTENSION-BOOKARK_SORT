# HANDOVER — Bookmark Brain v2

Read `../BOOKMARK-BRAIN-V2-HANDOFF.md` (the CTO spec) first. It is the source of truth.

## State: feature-complete against the spec. Not yet run in a browser.

Every §15 acceptance gate passes:

| Gate | Result |
|---|---|
| `tsc --noEmit`, strict, zero unjustified `any` | clean (one `any` remains, with the required comment: `search/keyword.ts:17`) |
| Zero writes to `chrome.bookmarks` | clean |
| All LLM traffic through `providers/` (`fetch(` grep) | clean |
| No keys in `dist/` | clean |
| No hex literals outside `tokens.css` | clean |
| Every §9.5 message handled, unknown → `{ok:false,error:"unknown message"}` | yes |
| Missing keys degrade gracefully | yes — search falls back to keyword-only + banner |
| Empty/loading/error states on every view | yes |
| `README.md` — install, keys, architecture, cost | written |

`node build.mjs` → `dist/` (background 34 KB, dashboard 15 KB, popup 5 KB, sidepanel 4 KB).
`test_core.ts` passes: Netscape parser, RRF math, grid filter/sort, collection ordering.

## Built

| Area | Files |
|---|---|
| Types + message contract | `src/lib/types.ts` |
| IndexedDB wrapper | `src/lib/db.ts` |
| Settings accessor | `src/lib/settings.ts` |
| Providers: Gemini embed+chat, OpenRouter chat, retry + fallback chain | `src/lib/providers/*` |
| Bookmark sync/diff, embed pipeline, HTML import parser | `src/lib/indexer.ts` |
| Enrichment: taxonomy bootstrap, batch 25, JSON-retry-once, resume-safe | `src/lib/enrich.ts` |
| Search: MiniSearch, cosine top-k, RRF + boosts, rerank, expand | `src/lib/search/*` |
| Collections CRUD + pin + pinned-first ordering | `src/lib/collections.ts` |
| Service worker: message router, debounced bookmark events, resume alarm, progress broadcasts | `src/background.ts` |
| Popup: search, keyboard nav, all states, status dot, memory composer | `src/popup.ts`, `src/ui/*` |
| Side panel: search + collections quick-list (pinned first), open-in-active-tab | `src/sidepanel.ts` |
| Dashboard: All items, Memories, Collections (+ detail, modal, pin/rename/delete), Import, Settings | `src/dashboard.ts`, `src/ui/item-grid.ts` |
| Icons (generated purple bookmark glyph) | `public/icons/*` |
| Design tokens + component CSS | `public/styles/*` |

## Decisions that deviate from a literal reading of the spec

Each is marked `// DECISION:` in code.

1. **`IMPORT_HTML` is parsed with a tag scanner, not `DOMParser`.** `DOMParser` does not exist in an
   MV3 service worker. The message contract is unchanged. (`src/lib/indexer.ts`)
2. **`db.clearAll()` + `WIPE_INDEX` message added** — Settings' "Wipe local index" button needs it.
3. **`PIN_COLLECTION` message added** to the `Msg` union — §10.4 and §10.5 both require pinned-first
   ordering, and nothing in §9.5 could set `pinned`.
4. **Dashboard reads IndexedDB directly** rather than via a message. Sending items over
   `chrome.runtime` would serialize a 768-float embedding per item. **Every write still goes through a
   message**, so the worker can call `invalidateIndex()`. This is the rule to preserve.
5. Tag colour `#c4a6ff` written as `rgba(196,166,255,1)` so `ui.css` stays hex-free per §15.

## What is left

**Only the live-key verification.** M1–M3 are verifiable statically and pass. M4–M6 need real keys and
a real bookmark library, i.e. your machine:

- **M4** — save a memory, find it by its note text within 2s; side panel opens from the popup button
  and survives navigation; memory delete works, bookmark delete is refused.
- **M5** — run `Enrich all` on ≥100 real bookmarks: every enriched item gets a description, 3–5 tags,
  and a valid category; progress bar tracks batches; re-categorize persists across reload.
  To exercise the malformed-JSON retry path, temporarily set `maxTokens: 10` in `enrich.ts` to force
  a truncated response.
- **M6** — import a real exported `bookmarks.html` with known duplicates, confirm the imported/skipped
  counts; toggle re-rank on and confirm reasons appear, off and confirm the chat provider is never
  called (drop a `console.count` in `providers/index.ts`); confirm a gibberish-adjacent query shows the
  "expanded search" banner; Tab through the popup and confirm visible focus on every control.

If something is broken, it will surface here — the code has never been loaded into Chrome.

```bash
npm install
npm run typecheck    # must stay clean
npm run build        # → dist/, then Load unpacked at chrome://extensions
```

## Rules that bind any future change

- No writes to `chrome.bookmarks`. No `fetch` outside `src/lib/providers/`. No frameworks, no new deps.
- All UI colours from `tokens.css` vars.
- `chrome.runtime.onMessage` async handlers must `return true`.
- After any items-store write from a new code path, call `invalidateIndex()`.
- UI pages may **read** IndexedDB directly; they must never **write** it.
