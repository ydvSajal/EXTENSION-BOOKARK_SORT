import type { Status } from "./lib/types";
import { sendMsg } from "./lib/types";
import { createMemoryComposer } from "./ui/memory-composer";
import { h } from "./ui/render";
import { createSearchView } from "./ui/search-view";

const app = document.getElementById("app")!;

const searchView = createSearchView({
  onOpen: (url, keepOpen) => {
    void chrome.tabs.create({ url, active: !keepOpen });
    if (!keepOpen) window.close();
  },
});

const sidePanelBtn = h("button", {
  className: "btn btn-icon",
  title: "Open side panel",
  onclick: async () => {
    // Must run inside the user-gesture handler (MV3 trap #5).
    const win = await chrome.windows.getCurrent();
    if (win.id !== undefined) await chrome.sidePanel.open({ windowId: win.id });
    window.close();
  },
}, "◨");

const dashboardBtn = h("button", {
  className: "btn btn-icon",
  title: "Open dashboard",
  onclick: () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
    window.close();
  },
}, "▦");

const composer = createMemoryComposer();
const statusDot = h("span", { className: "status-dot" });
const statusText = h("span", { className: "status-text" });

const footer = h("div", { className: "popup-footer" },
  h("div", { className: "status" }, statusDot, statusText),
  h("button", { className: "btn btn-secondary", onclick: () => composer.toggle() }, "＋ Remember this tab"),
);

app.append(
  h("div", { className: "popup-header" }, searchView, h("div", { className: "header-btns" }, sidePanelBtn, dashboardBtn)),
  composer.root,
  footer,
);

function applyStatus(s: Status): void {
  const busy = s.phase === "scanning" || s.phase === "embedding" || s.phase === "enriching";
  statusDot.className = `status-dot ${s.phase === "error" ? "dot-error" : busy ? "dot-busy" : "dot-ready"}`;
  statusText.textContent =
    s.phase === "error" ? (s.error ?? "error")
    : busy ? `${s.phase}… ${s.done}/${s.total}`
    : `${s.itemCount} items`;
}

void sendMsg<{ ok: true } & Status>({ type: "GET_STATUS" }).then((s) => { if (s.ok) applyStatus(s); });
chrome.runtime.onMessage.addListener((msg: { type?: string } & Status) => {
  if (msg.type === "INDEX_PROGRESS") applyStatus(msg);
});
