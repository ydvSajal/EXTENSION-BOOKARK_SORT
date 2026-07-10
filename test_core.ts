// Minimal self-check for pure logic. Run: node build-test.mjs (bundles + runs).
import { sortCollections } from "./src/lib/collections";
import { fuseResults } from "./src/lib/search/fuse";
import { parseBookmarksHtml } from "./src/lib/indexer";
import type { Collection, IndexedItem } from "./src/lib/types";
import { distinctCategories, distinctTags, EMPTY_FILTER, filterSortItems } from "./src/ui/item-grid";

// --- Netscape parser ---
const html = `
<DL><p>
  <DT><H3 ADD_DATE="1">Dev</H3>
  <DL><p>
    <DT><H3>ESP32</H3>
    <DL><p>
      <DT><A HREF="https://example.com/i2s" ADD_DATE="1700000000">I2S mic &amp; DMA</A>
    </DL><p>
    <DT><A HREF="https://example.com/dev">Dev root link</A>
  </DL><p>
  <DT><A HREF="javascript:void(0)">bad</A>
  <DT><A HREF="https://example.com/top" ADD_DATE="1700000001">Top level</A>
</DL><p>`;

const parsed = parseBookmarksHtml(html);
console.assert(parsed.length === 3, "expect 3 entries, got " + parsed.length);
console.assert(parsed[0].folder === "Dev / ESP32", "nested folder path, got " + parsed[0].folder);
console.assert(parsed[0].title === "I2S mic & DMA", "entity decode, got " + parsed[0].title);
console.assert(parsed[0].createdAt === 1700000000000, "add_date seconds->ms");
console.assert(parsed[1].folder === "Dev", "parent folder after </DL> pop, got " + parsed[1].folder);
console.assert(parsed[2].folder === undefined, "top-level has no folder");

// --- RRF fusion + boosts ---
const item = (id: string, extra: Partial<IndexedItem> = {}): IndexedItem => ({
  id, type: "bookmark", title: id, url: "https://x.com/" + id, createdAt: 0, ...extra,
});
const items = new Map([
  ["a", item("a")],
  ["b", item("b", { type: "memory" })],
  ["c", item("c", { title: "exact query match" })],
]);
// b ranks 2nd in both lists; a 1st in one; c 1st in the other.
const fused = fuseResults([["a", "b"], ["c", "b"]], items, "exact query match");
console.assert(fused.length === 3, "3 fused results");
const score = (id: string) => fused.find((r) => r.item.id === id)!.score;
// b: RRF 2/(60+2)=0.03226 + memory .02 = .05226; c: 1/61 + title .03 = .04639; a: 1/61 = .01639
console.assert(fused[0].item.id === "b", "memory boost + double list wins, got " + fused[0].item.id);
console.assert(fused[1].item.id === "c", "title boost second");
console.assert(Math.abs(score("a") - 1 / 61) < 1e-9, "plain RRF score");

// --- grid filter + sort ---
const grid: IndexedItem[] = [
  { id: "1", type: "bookmark", title: "Zebra", url: "https://a.com/z", createdAt: 300, category: "Dev", tags: ["rust"] },
  { id: "2", type: "memory", title: "Apple", url: "https://b.com/a", createdAt: 200, category: "Dev", note: "about ESP32" },
  { id: "3", type: "bookmark", title: "Mango", url: "https://c.com/m", createdAt: 100, category: "News", tags: ["rust", "web"] },
];
const ids = (r: IndexedItem[]) => r.map((i) => i.id).join(",");

console.assert(ids(filterSortItems(grid, EMPTY_FILTER)) === "1,2,3", "newest first");
console.assert(ids(filterSortItems(grid, { ...EMPTY_FILTER, sort: "title" })) === "2,3,1", "title sort");
console.assert(ids(filterSortItems(grid, { ...EMPTY_FILTER, category: "Dev" })) === "1,2", "category filter");
console.assert(ids(filterSortItems(grid, { ...EMPTY_FILTER, tag: "rust" })) === "1,3", "tag filter");
console.assert(ids(filterSortItems(grid, { ...EMPTY_FILTER, query: "esp32" })) === "2", "query hits note, case-insensitive");
console.assert(ids(filterSortItems(grid, { ...EMPTY_FILTER, query: "c.com" })) === "3", "query hits url");
console.assert(ids(filterSortItems(grid, { ...EMPTY_FILTER, category: "Dev", tag: "rust" })) === "1", "filters AND together");
console.assert(distinctCategories(grid).join(",") === "Dev,News", "distinct categories sorted");
console.assert(distinctTags(grid).join(",") === "rust,web", "distinct tags deduped");

// --- collection ordering: pinned first, then name ---
const col = (name: string, pinned: boolean): Collection =>
  ({ id: name, name, kind: "manual", pinned, createdAt: 0 });
const sorted = sortCollections([col("beta", false), col("zeta", true), col("alpha", false)]);
console.assert(sorted.map((c) => c.name).join(",") === "zeta,alpha,beta", "pinned first then name");

console.log("test_core: all assertions passed");
