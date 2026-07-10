import { sortCollections } from "./lib/collections";
import type { Collection, IndexedItem } from "./lib/types";
import { sendMsg } from "./lib/types";
import { h } from "./ui/render";
import { createSearchView } from "./ui/search-view";

const app = document.getElementById("app")!;

async function openUrl(url: string, newTab: boolean): Promise<void> {
  if (newTab) {
    void chrome.tabs.create({ url });
    return;
  }
  // Open in the ACTIVE tab so the panel stays useful while browsing.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) void chrome.tabs.update(tab.id, { url });
  else void chrome.tabs.create({ url });
}

const searchView = createSearchView({ onOpen: (url, newTab) => void openUrl(url, newTab) });

// ---------------- collections quick-list (pinned first) ----------------

const quickList = h("div", { className: "quick-list" });

type ColWithCount = Collection & { count: number };

/** Collapsed: collection rows. Expanded: that collection's items. */
async function renderQuickList(): Promise<void> {
  const resp = await sendMsg<{ ok: true; collections: ColWithCount[] }>({ type: "LIST_COLLECTIONS" });
  if (!resp.ok) {
    quickList.replaceChildren(h("div", { className: "error-box" }, resp.error));
    return;
  }
  const cols = sortCollections(resp.collections);
  if (cols.length === 0) {
    quickList.replaceChildren();
    return;
  }

  quickList.replaceChildren(
    h("div", { className: "quick-head" }, "Collections"),
    ...cols.map(quickRow),
  );
}

function quickRow(col: ColWithCount): HTMLElement {
  const items = h("div", { className: "quick-items", hidden: "true" });
  let loaded = false;

  const row = h("div", {
    className: "quick-row",
    onclick: async () => {
      const showing = !items.hasAttribute("hidden");
      items.toggleAttribute("hidden", showing);
      if (showing || loaded) return;
      loaded = true;
      items.replaceChildren(h("div", { className: "hint" }, "Loading…"));
      const resp = await sendMsg<{ ok: true; items: IndexedItem[] }>({ type: "GET_COLLECTION_ITEMS", id: col.id });
      if (!resp.ok) { items.replaceChildren(h("div", { className: "error-box" }, resp.error)); return; }
      if (resp.items.length === 0) { items.replaceChildren(h("div", { className: "hint" }, "Empty.")); return; }
      items.replaceChildren(...resp.items.map((i) =>
        h("div", {
          className: "quick-item",
          title: i.url,
          onclick: (e: MouseEvent) => { e.stopPropagation(); void openUrl(i.url, e.ctrlKey || e.metaKey); },
        }, i.title)));
    },
  },
    h("span", { className: "quick-name" }, `${col.pinned ? "★ " : ""}${col.name}`),
    h("span", { className: "nav-count" }, String(col.count)),
  );

  return h("div", {}, row, items);
}

app.append(h("div", { className: "sidepanel" }, searchView, quickList));

void renderQuickList();
