import { sortCollections } from "./lib/collections";
// DECISION: dashboard reads IndexedDB directly (same extension origin as the worker).
// Sending items over chrome.runtime would serialize a 768-float embedding per item.
// Every WRITE still goes through a message so the worker can invalidateIndex().
import { getAllItems } from "./lib/db";
import { parseBookmarksHtml } from "./lib/indexer";
import { getSettings, setSettings } from "./lib/settings";
import type { Collection, IndexedItem, Status } from "./lib/types";
import { sendMsg } from "./lib/types";
import type { CardOptions, GridFilter, Sort } from "./ui/item-grid";
import {
  distinctCategories, distinctTags, EMPTY_FILTER, errorBox, filterSortItems, loadingGrid, renderGrid,
} from "./ui/item-grid";
import { h } from "./ui/render";

const app = document.getElementById("app")!;
const views = ["all", "memories", "collections", "import", "settings"] as const;
type View = (typeof views)[number];

const main = h("main", { className: "dash-main" });
const progressBar = h("div", { className: "progress-bar", style: "width:0%" });
const progressError = h("div", { className: "error-box", hidden: "true" });
const pinnedNav = h("div", { className: "nav-sub" });

function navItem(view: View, label: string): HTMLElement {
  return h("a", { className: "nav-item", href: `#${view}` }, label);
}

app.append(
  h("div", { className: "progress-track" }, progressBar),
  progressError,
  h("div", { className: "dash-layout" },
    h("aside", { className: "dash-sidebar" },
      h("div", { className: "dash-brand" }, "Bookmark Brain"),
      navItem("all", "All items"),
      navItem("memories", "Memories"),
      navItem("collections", "Collections"),
      pinnedNav,
      navItem("import", "Import"),
      navItem("settings", "Settings"),
    ),
    main,
  ),
);

// ---------------- routing ----------------
// hash = "#view" or "#collections/col:<uuid>"

function parseHash(): { view: View; param?: string } {
  const [raw, param] = location.hash.slice(1).split("/");
  const view = (views as readonly string[]).includes(raw) ? (raw as View) : "all";
  return { view, param };
}

function route(): void {
  const { view, param } = parseHash();
  for (const a of app.querySelectorAll(".nav-item")) {
    a.classList.toggle("active", a.getAttribute("href") === `#${view}`);
  }
  main.replaceChildren(
    view === "settings" ? settingsView()
    : view === "import" ? importView()
    : view === "collections" ? (param ? collectionDetailView(param) : collectionsView())
    : itemsView(view),
  );
}

window.addEventListener("hashchange", route);

/** Re-render current view (after a mutation). */
function refresh(): void {
  route();
  void renderPinnedNav();
}

// ---------------- All items / Memories ----------------

function itemsView(view: "all" | "memories"): HTMLElement {
  const root = h("div", {}, h("h1", {}, view === "all" ? "All items" : "Memories"));
  const body = h("div", {}, loadingGrid());
  const toolbar = h("div", { className: "toolbar" });
  root.append(toolbar, body);

  const filter: GridFilter = { ...EMPTY_FILTER };

  void getAllItems().then((all) => {
    const items = view === "memories" ? all.filter((i) => i.type === "memory") : all;
    const categories = distinctCategories(all);
    const tags = distinctTags(items);
    const cardOpts: CardOptions = { categories, onChanged: refresh };

    const draw = (): void => {
      body.replaceChildren(renderGrid(
        filterSortItems(items, filter),
        cardOpts,
        items.length === 0
          ? (view === "memories" ? "No memories yet — save one from the popup." : "No items indexed yet. Try Re-index in Settings.")
          : "No items match these filters.",
      ));
    };

    const search = h("input", {
      className: "input toolbar-search", type: "search", placeholder: "Filter items…",
      oninput: (e: Event) => { filter.query = (e.target as HTMLInputElement).value; draw(); },
    });

    const chips = h("div", { className: "chip-row" },
      ...["", ...categories].map((c) => {
        const chip = h("button", {
          className: `chip chip-btn${c === filter.category ? " chip-on" : ""}`,
          onclick: () => {
            filter.category = filter.category === c ? "" : c;
            for (const el of chips.querySelectorAll(".chip-btn")) el.classList.remove("chip-on");
            if (filter.category) chip.classList.add("chip-on");
            else chips.querySelector(".chip-btn")?.classList.add("chip-on");
            draw();
          },
        }, c || "All");
        if (c === "") chip.classList.add("chip-on");
        return chip;
      }),
    );

    const tagSelect = h("select", {
      className: "input toolbar-select",
      onchange: (e: Event) => { filter.tag = (e.target as HTMLSelectElement).value; draw(); },
    },
      h("option", { value: "" }, "All tags"),
      ...tags.map((t) => h("option", { value: t }, t)),
    );

    const sortSelect = h("select", {
      className: "input toolbar-select",
      onchange: (e: Event) => { filter.sort = (e.target as HTMLSelectElement).value as Sort; draw(); },
    },
      h("option", { value: "newest" }, "Newest"),
      h("option", { value: "title" }, "Title"),
    );

    toolbar.replaceChildren(search, chips, tagSelect, sortSelect);
    draw();
  }).catch((e: unknown) => body.replaceChildren(errorBox(msgOf(e))));

  return root;
}

// ---------------- Collections ----------------

function collectionsView(): HTMLElement {
  const root = h("div", {}, h("h1", {}, "Collections"));
  const bar = h("div", { className: "toolbar" },
    h("button", { className: "btn btn-primary", onclick: openNewCollectionModal }, "New collection"),
  );
  const body = h("div", {}, loadingGrid());
  root.append(bar, body);

  void listCols().then((cols) => {
    if (cols.length === 0) {
      body.replaceChildren(h("div", { className: "hint" },
        "No collections yet. Run “Enrich all” in Settings to auto-create category collections, or make one above."));
      return;
    }
    body.replaceChildren(h("div", { className: "card-grid" }, ...cols.map(collectionCard)));
  }).catch((e: unknown) => body.replaceChildren(errorBox(msgOf(e))));

  return root;
}

type ColWithCount = Collection & { count: number };

async function listCols(): Promise<ColWithCount[]> {
  const resp = await sendMsg<{ ok: true; collections: ColWithCount[] }>({ type: "LIST_COLLECTIONS" });
  if (!resp.ok) throw new Error(resp.error);
  return sortCollections(resp.collections);
}

function collectionCard(col: ColWithCount): HTMLElement {
  const open = (): void => { location.hash = `#collections/${col.id}`; };

  return h("article", { className: "card col-card" },
    h("div", { className: "card-head" },
      h("button", {
        className: `btn-star${col.pinned ? " pinned" : ""}`,
        title: col.pinned ? "Unpin" : "Pin",
        onclick: async (e: Event) => {
          e.stopPropagation();
          const resp = await sendMsg({ type: "PIN_COLLECTION", id: col.id, pinned: !col.pinned });
          if (!resp.ok) alert(resp.error);
          refresh();
        },
      }, col.pinned ? "★" : "☆"),
      h("span", { className: "card-title col-name", onclick: open }, col.name),
    ),
    h("div", { className: "card-tags" },
      h("span", { className: "chip chip-kind" }, col.kind),
      h("span", { className: "card-meta" }, `${col.count} item${col.count === 1 ? "" : "s"}`),
    ),
    h("div", { className: "card-foot" },
      h("button", { className: "btn btn-secondary btn-sm", onclick: open }, "Open"),
      h("button", {
        className: "btn btn-secondary btn-sm",
        onclick: async () => {
          const name = prompt("Rename collection", col.name)?.trim();
          if (!name || name === col.name) return;
          const resp = await sendMsg({ type: "RENAME_COLLECTION", id: col.id, name });
          if (!resp.ok) alert(resp.error);
          refresh();
        },
      }, "Rename"),
      h("button", {
        className: "btn btn-danger btn-sm",
        onclick: async () => {
          if (!confirm(`Delete collection "${col.name}"? Items are kept.`)) return;
          const resp = await sendMsg({ type: "DELETE_COLLECTION", id: col.id });
          if (!resp.ok) alert(resp.error);
          refresh();
        },
      }, "Delete"),
    ),
  );
}

function collectionDetailView(id: string): HTMLElement {
  const root = h("div", {},
    h("a", { className: "back-link", href: "#collections" }, "← Collections"),
    h("h1", { className: "col-detail-title" }, "…"),
  );
  const body = h("div", {}, loadingGrid());
  root.append(body);

  void Promise.all([
    sendMsg<{ ok: true; items: IndexedItem[] }>({ type: "GET_COLLECTION_ITEMS", id }),
    getAllItems(),
    listCols(),
  ]).then(([resp, all, cols]) => {
    const col = cols.find((c) => c.id === id);
    root.querySelector(".col-detail-title")!.textContent = col?.name ?? "Collection";
    if (!resp.ok) { body.replaceChildren(errorBox(resp.error)); return; }
    const opts: CardOptions = { categories: distinctCategories(all), onChanged: refresh };
    body.replaceChildren(renderGrid(
      filterSortItems(resp.items, EMPTY_FILTER), opts, "This collection is empty.",
    ));
  }).catch((e: unknown) => body.replaceChildren(errorBox(msgOf(e))));

  return root;
}

function openNewCollectionModal(): void {
  const nameInput = h("input", { className: "input", type: "text", placeholder: "Collection name" }) as HTMLInputElement;
  const kindSelect = h("select", { className: "input" },
    h("option", { value: "manual" }, "manual — add items by hand"),
    h("option", { value: "category" }, "category — items with a matching category"),
    h("option", { value: "auto-domain" }, "auto-domain — items from one hostname"),
  ) as HTMLSelectElement;
  const ruleInput = h("input", { className: "input", type: "text", placeholder: "Category name or hostname", hidden: "true" }) as HTMLInputElement;
  const err = h("div", { className: "error-box", hidden: "true" });

  kindSelect.addEventListener("change", () => {
    ruleInput.toggleAttribute("hidden", kindSelect.value === "manual");
  });

  const close = (): void => overlay.remove();

  const create = async (): Promise<void> => {
    const name = nameInput.value.trim();
    if (!name) { err.textContent = "Name is required."; err.removeAttribute("hidden"); return; }
    const kind = kindSelect.value as Collection["kind"];
    const rule = kind === "manual" ? undefined : (ruleInput.value.trim() || name);
    const resp = await sendMsg({ type: "CREATE_COLLECTION", name, kind, rule });
    if (!resp.ok) { err.textContent = resp.error; err.removeAttribute("hidden"); return; }
    close();
    refresh();
  };

  const overlay = h("div", {
    className: "modal-overlay",
    onclick: (e: Event) => { if (e.target === overlay) close(); },
  },
    h("div", { className: "modal" },
      h("h2", {}, "New collection"),
      nameInput, kindSelect, ruleInput, err,
      h("div", { className: "btn-row" },
        h("button", { className: "btn btn-primary", onclick: () => void create() }, "Create"),
        h("button", { className: "btn btn-secondary", onclick: close }, "Cancel"),
      ),
    ),
  );

  document.addEventListener("keydown", function esc(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    close();
    document.removeEventListener("keydown", esc);
  });

  document.body.append(overlay);
  nameInput.focus();
}

// ---------------- Import ----------------

function importView(): HTMLElement {
  const status = h("div", { className: "hint" });
  const importBtn = h("button", { className: "btn btn-primary", hidden: "true" }) as HTMLButtonElement;
  let html = "";

  const accept = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    if (!/\.html?$/i.test(file.name)) {
      status.className = "error-box";
      status.textContent = "Pick an .html file exported from Chrome.";
      return;
    }
    html = await file.text();
    const found = parseBookmarksHtml(html).length;
    status.className = "hint";
    if (found === 0) {
      status.className = "error-box";
      status.textContent = "No bookmarks found in that file.";
      importBtn.hidden = true;
      return;
    }
    status.textContent = `${file.name}`;
    importBtn.textContent = `Found ${found} — Import`;
    importBtn.hidden = false;
  };

  importBtn.addEventListener("click", async () => {
    importBtn.disabled = true;
    importBtn.textContent = "Importing…";
    const resp = await sendMsg<{ ok: true; imported: number; skipped: number }>({ type: "IMPORT_HTML", html });
    importBtn.hidden = true;
    importBtn.disabled = false;
    if (!resp.ok) {
      status.className = "error-box";
      status.textContent = resp.error;
      return;
    }
    status.className = "hint";
    status.textContent = `Imported ${resp.imported}, skipped ${resp.skipped} duplicates.`;
  });

  const fileInput = h("input", {
    type: "file", accept: ".html,text/html", hidden: "true",
    onchange: (e: Event) => void accept((e.target as HTMLInputElement).files?.[0]),
  }) as HTMLInputElement;

  const zone = h("div", {
    className: "dropzone",
    onclick: () => fileInput.click(),
    ondragover: (e: DragEvent) => { e.preventDefault(); zone.classList.add("drag"); },
    ondragleave: () => zone.classList.remove("drag"),
    ondrop: (e: DragEvent) => {
      e.preventDefault();
      zone.classList.remove("drag");
      void accept(e.dataTransfer?.files[0]);
    },
  },
    h("div", { className: "dropzone-title" }, "Drop bookmarks.html here"),
    h("div", { className: "hint" }, "or click to choose a file"),
  );

  return h("div", {},
    h("h1", {}, "Import"),
    h("p", { className: "hint import-copy" }, "Export from Chrome → Bookmark manager → ⋮ → Export bookmarks"),
    zone, fileInput, importBtn, status,
  );
}

// ---------------- Settings ----------------

function settingsView(): HTMLElement {
  const root = h("div", { className: "settings" }, h("h1", {}, "Settings"));

  void getSettings().then((settings) => {
    const geminiRow = keyRow("Gemini API key", settings.geminiKey, "gemini",
      (v) => setSettings({ geminiKey: v }));
    const orRow = keyRow("OpenRouter API key", settings.openrouterKey, "openrouter",
      (v) => setSettings({ openrouterKey: v }));

    const modelInput = h("input", {
      className: "input", type: "text", value: settings.chatModel,
      onchange: (e: Event) => void setSettings({ chatModel: (e.target as HTMLInputElement).value.trim() }),
    });

    const rerankToggle = h("input", {
      type: "checkbox",
      onchange: (e: Event) => void setSettings({ rerankEnabled: (e.target as HTMLInputElement).checked }),
    }) as HTMLInputElement;
    rerankToggle.checked = settings.rerankEnabled;

    const excludeInput = h("input", {
      className: "input", type: "text",
      placeholder: "Comma-separated folder prefixes, e.g. Archive, Old Stuff",
      value: settings.enrichExcludeFolders.join(", "),
      onchange: (e: Event) => void setSettings({
        enrichExcludeFolders: (e.target as HTMLInputElement).value.split(",").map((s) => s.trim()).filter(Boolean),
      }),
    });

    const actionStatus = h("div", { className: "hint" });

    root.append(
      section("API keys", geminiRow, orRow),
      section("Chat model", modelInput),
      section("Re-rank results (LLM)", h("label", { className: "toggle-row" }, rerankToggle, " Enable LLM re-rank of top results")),
      section("Exclude folders from enrichment", excludeInput),
      section("Maintenance",
        h("div", { className: "btn-row" },
          h("button", { className: "btn btn-secondary", onclick: () => { void sendMsg({ type: "REINDEX" }); actionStatus.textContent = "Re-index started."; } }, "Re-index"),
          h("button", {
            className: "btn btn-secondary",
            onclick: async () => {
              const s = await sendMsg<{ ok: true } & Status>({ type: "GET_STATUS" });
              const n = s.ok ? s.itemCount : 0;
              if (confirm(`Enrich all items? ~${Math.ceil(n / 25)} API calls.`)) {
                void sendMsg({ type: "ENRICH_ALL" });
                actionStatus.textContent = "Enrichment started.";
              }
            },
          }, "Enrich all"),
          h("button", {
            className: "btn btn-danger",
            onclick: () => {
              if (confirm("Wipe the local index? Bookmarks in Chrome are untouched; memories and enrichment data are deleted.")) {
                void sendMsg({ type: "WIPE_INDEX" }).then(() => { actionStatus.textContent = "Index wiped."; });
              }
            },
          }, "Wipe local index"),
        ),
        actionStatus,
      ),
    );
  });

  return root;
}

function section(title: string, ...children: (HTMLElement | string)[]): HTMLElement {
  return h("section", { className: "settings-section" }, h("h2", {}, title), ...children);
}

function keyRow(
  label: string,
  value: string,
  provider: "gemini" | "openrouter",
  save: (v: string) => Promise<void>,
): HTMLElement {
  const input = h("input", { className: "input", type: "password", value }) as HTMLInputElement;
  const result = h("span", { className: "test-result" });

  input.addEventListener("change", () => void save(input.value.trim()));

  const showBtn = h("button", {
    className: "btn btn-secondary btn-sm",
    onclick: () => { input.type = input.type === "password" ? "text" : "password"; },
  }, "👁");

  const testBtn = h("button", {
    className: "btn btn-secondary btn-sm",
    onclick: async () => {
      await save(input.value.trim());
      result.textContent = "…";
      const resp = await sendMsg({ type: "TEST_PROVIDER", provider });
      result.textContent = resp.ok ? "✓" : resp.error;
      result.className = `test-result ${resp.ok ? "test-ok" : "test-err"}`;
    },
  }, "Test");

  return h("div", { className: "key-row" },
    h("label", { className: "key-label" }, label),
    h("div", { className: "key-controls" }, input, showBtn, testBtn),
    result,
  );
}

// ---------------- pinned collections in the sidebar ----------------

async function renderPinnedNav(): Promise<void> {
  const cols = await listCols().catch(() => []);
  pinnedNav.replaceChildren(...cols
    .filter((c) => c.pinned)
    .map((c) => h("a", { className: "nav-sub-item", href: `#collections/${c.id}` },
      h("span", {}, `★ ${c.name}`),
      h("span", { className: "nav-count" }, String(c.count)),
    )));
}

// ---------------- progress broadcasts ----------------

chrome.runtime.onMessage.addListener((msg: { type?: string } & Status) => {
  if (msg.type !== "INDEX_PROGRESS") return;
  const busy = msg.phase === "scanning" || msg.phase === "embedding" || msg.phase === "enriching";
  const pct = busy && msg.total > 0 ? Math.round((msg.done / msg.total) * 100) : busy ? 5 : 0;
  progressBar.style.width = `${pct}%`;
  progressError.toggleAttribute("hidden", msg.phase !== "error");
  if (msg.phase === "error") progressError.textContent = msg.error ?? "Something went wrong.";
});

function msgOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------- boot ----------------

route();
void renderPinnedNav();
