import type { SearchMode, SearchResult } from "../lib/types";
import { sendMsg } from "../lib/types";
import { h } from "./render";

export interface SearchViewOptions {
  /** Called on Enter / click. `keepOpen` = Ctrl held. */
  onOpen: (url: string, keepOpen: boolean) => void;
  placeholder?: string;
}

interface SearchOk { ok: true; results: SearchResult[]; mode: SearchMode; }

const DEBOUNCE_MS = 200;

/**
 * Shared search box + results list used by popup and side panel.
 * Returns the root element; caller mounts it.
 */
export function createSearchView(opts: SearchViewOptions): HTMLElement {
  let results: SearchResult[] = [];
  let selected = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requestSeq = 0;

  const input = h("input", {
    className: "input search-input",
    type: "text",
    placeholder: opts.placeholder ?? "Search bookmarks & memories…",
    autofocus: "true",
  }) as HTMLInputElement;

  const banner = h("div", { className: "banner", hidden: "true" });
  const list = h("div", { className: "results" });
  const root = h("div", { className: "search-view" }, input, banner, list);

  function setBanner(text: string | null): void {
    banner.textContent = text ?? "";
    banner.toggleAttribute("hidden", text === null);
  }

  function renderRows(): void {
    list.replaceChildren();
    results.forEach((r, i) => {
      const host = safeHost(r.item.url);
      const line2 = r.item.type === "memory" ? r.item.url : [r.item.folder, host].filter(Boolean).join(" · ");
      const line3 = r.item.description ?? r.item.note;
      const row = h(
        "div",
        {
          className: `result-row${i === selected ? " selected" : ""}`,
          onclick: (e: MouseEvent) => opts.onOpen(r.item.url, e.ctrlKey || e.metaKey),
        },
        h("div", { className: "row-line1" },
          h("span", { className: `type-tag ${tagClass(r.item.type)}` }, tagLabel(r.item.type)),
          h("span", { className: "row-title" }, r.item.title),
        ),
        h("div", { className: "row-line2" }, line2),
        line3 ? h("div", { className: "row-line3" }, line3) : null,
        r.reason ? h("div", { className: "row-reason" }, r.reason) : null,
      );
      list.append(row);
    });
  }

  function renderState(state: "empty" | "loading" | "none" | "results" | "error", detail?: string): void {
    if (state === "empty") {
      list.replaceChildren(h("div", { className: "hint" }, "Type to search your bookmarks and memories"));
    } else if (state === "loading") {
      list.replaceChildren(...[0, 1, 2].map(() => h("div", { className: "skeleton-row" })));
    } else if (state === "none") {
      list.replaceChildren(h("div", { className: "hint" }, "No matches — semantic search, try different words"));
    } else if (state === "error") {
      list.replaceChildren(
        h("div", { className: "error-box" },
          detail ?? "Something went wrong.",
          " ",
          h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); void chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#settings") }); } }, "Open Settings"),
        ),
      );
    } else {
      renderRows();
    }
  }

  async function runSearch(query: string): Promise<void> {
    const seq = ++requestSeq;
    renderState("loading");
    setBanner(null);
    const resp = await sendMsg<SearchOk>({ type: "SEARCH", query });
    if (seq !== requestSeq) return; // stale response
    if (!resp.ok) {
      renderState("error", (resp as { error?: string }).error);
      return;
    }
    results = resp.results;
    selected = results.length > 0 ? 0 : -1;
    if (resp.mode === "keyword-only") setBanner("keyword-only (add Gemini key for semantic search)");
    else if (resp.mode === "expanded") setBanner("expanded search");
    renderState(results.length === 0 ? "none" : "results");
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) {
      requestSeq++;
      results = [];
      selected = -1;
      setBanner(null);
      renderState("empty");
      return;
    }
    timer = setTimeout(() => void runSearch(q), DEBOUNCE_MS);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length) { selected = (selected + 1) % results.length; renderRows(); }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length) { selected = (selected - 1 + results.length) % results.length; renderRows(); }
    } else if (e.key === "Enter" && selected >= 0) {
      opts.onOpen(results[selected].item.url, e.ctrlKey || e.metaKey);
    } else if (e.key === "Escape") {
      if (input.value) {
        e.preventDefault();
        input.value = "";
        input.dispatchEvent(new Event("input"));
      } // second Esc closes the popup natively
    }
  });

  renderState("empty");
  return root;
}

function safeHost(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

function tagClass(type: string): string {
  return type === "memory" ? "tag-mem" : type === "imported" ? "tag-imp" : "tag-bm";
}

function tagLabel(type: string): string {
  return type === "memory" ? "mem" : type === "imported" ? "imp" : "bm";
}
