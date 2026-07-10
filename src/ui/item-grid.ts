import type { IndexedItem } from "../lib/types";
import { sendMsg } from "../lib/types";
import { h } from "./render";

export type Sort = "newest" | "title";

export interface GridFilter {
  query: string;
  category: string;  // "" = all
  tag: string;       // "" = all
  sort: Sort;
}

export const EMPTY_FILTER: GridFilter = { query: "", category: "", tag: "", sort: "newest" };

function host(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

/** Pure — the only non-trivial logic in this file, covered by test_core.ts. */
export function filterSortItems(items: IndexedItem[], f: GridFilter): IndexedItem[] {
  const q = f.query.trim().toLowerCase();
  const out = items.filter((i) => {
    if (f.category && i.category !== f.category) return false;
    if (f.tag && !(i.tags ?? []).includes(f.tag)) return false;
    if (!q) return true;
    return (
      i.title.toLowerCase().includes(q) ||
      i.url.toLowerCase().includes(q) ||
      (i.description ?? "").toLowerCase().includes(q) ||
      (i.note ?? "").toLowerCase().includes(q) ||
      (i.tags ?? []).some((t) => t.includes(q))
    );
  });
  out.sort(f.sort === "title"
    ? (a, b) => a.title.localeCompare(b.title)
    : (a, b) => b.createdAt - a.createdAt);
  return out;
}

export function distinctCategories(items: IndexedItem[]): string[] {
  return [...new Set(items.map((i) => i.category).filter((c): c is string => !!c))].sort();
}

export function distinctTags(items: IndexedItem[]): string[] {
  return [...new Set(items.flatMap((i) => i.tags ?? []))].sort();
}

function fmtDate(ms: number): string {
  return ms ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
}

function tagClass(t: IndexedItem["type"]): string {
  return t === "memory" ? "tag-mem" : t === "imported" ? "tag-imp" : "tag-bm";
}
function tagLabel(t: IndexedItem["type"]): string {
  return t === "memory" ? "mem" : t === "imported" ? "imp" : "bm";
}

export interface CardOptions {
  categories: string[];
  /** Called after a mutation so the caller can refetch + rerender. */
  onChanged: () => void;
}

function card(item: IndexedItem, opts: CardOptions): HTMLElement {
  const catSelect = h("select", {
    className: "input card-cat",
    title: "Category",
    onchange: async (e: Event) => {
      const category = (e.target as HTMLSelectElement).value;
      const resp = await sendMsg({ type: "RECATEGORIZE", itemId: item.id, category });
      if (!resp.ok) alert(resp.error);
      opts.onChanged();
    },
  }) as HTMLSelectElement;

  const cats = opts.categories.includes(item.category ?? "") || !item.category
    ? opts.categories
    : [...opts.categories, item.category];
  for (const c of cats) {
    const o = h("option", { value: c }, c) as HTMLOptionElement;
    if (c === item.category) o.selected = true;
    catSelect.append(o);
  }
  if (!item.category) {
    const o = h("option", { value: "" }, "— none —") as HTMLOptionElement;
    o.selected = true;
    catSelect.prepend(o);
  }

  // Chrome bookmarks are read-only (spec §1) — only memories/imports are deletable.
  const deletable = item.type !== "bookmark";
  const delBtn = deletable
    ? h("button", {
        className: "btn btn-danger btn-sm",
        title: "Delete",
        onclick: async () => {
          if (!confirm(`Delete "${item.title}"? This cannot be undone.`)) return;
          const resp = await sendMsg({ type: "DELETE_ITEM", id: item.id });
          if (!resp.ok) alert(resp.error);
          opts.onChanged();
        },
      }, "Delete")
    : null;

  return h("article", { className: "card" },
    h("div", { className: "card-head" },
      h("span", { className: `type-tag ${tagClass(item.type)}` }, tagLabel(item.type)),
      h("a", { className: "card-title", href: item.url, target: "_blank", rel: "noreferrer", title: item.title }, item.title),
    ),
    h("p", { className: "card-desc" }, item.description ?? item.note ?? ""),
    h("div", { className: "card-tags" }, ...(item.tags ?? []).map((t) => h("span", { className: "chip chip-tag" }, t))),
    h("div", { className: "card-foot" },
      h("span", { className: "card-meta", title: item.url }, host(item.url)),
      h("span", { className: "card-meta" }, fmtDate(item.createdAt)),
      catSelect,
      delBtn,
    ),
  );
}

/** Renders a card grid, or the appropriate empty state. */
export function renderGrid(items: IndexedItem[], opts: CardOptions, emptyText: string): HTMLElement {
  if (items.length === 0) return h("div", { className: "hint" }, emptyText);
  return h("div", { className: "card-grid" }, ...items.map((i) => card(i, opts)));
}

export function loadingGrid(): HTMLElement {
  return h("div", { className: "card-grid" }, ...[0, 1, 2, 3, 4, 5].map(() => h("div", { className: "skeleton-card" })));
}

export function errorBox(message: string): HTMLElement {
  return h("div", { className: "error-box" }, message);
}
