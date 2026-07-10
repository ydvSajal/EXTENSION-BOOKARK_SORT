import { sendMsg } from "../lib/types";
import { h } from "./render";

/**
 * Collapsible "Remember this tab" composer. Saves a memory for the active tab.
 * Returns { root, toggle } — footer button calls toggle().
 */
export function createMemoryComposer(): { root: HTMLElement; toggle: () => void } {
  const textarea = h("textarea", {
    className: "input composer-note",
    placeholder: "Why is this tab worth remembering?",
    rows: "3",
  }) as HTMLTextAreaElement;

  const statusLine = h("div", { className: "composer-status" });

  const saveBtn = h("button", { className: "btn btn-primary", onclick: () => void save() }, "Save memory") as HTMLButtonElement;

  const root = h("div", { className: "composer", hidden: "true" }, textarea, h("div", { className: "composer-actions" }, saveBtn, statusLine));

  async function save(): Promise<void> {
    const note = textarea.value.trim();
    if (!note) { statusLine.textContent = "Write a note first."; return; }
    saveBtn.disabled = true;
    statusLine.textContent = "Saving…";
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) {
      statusLine.textContent = "No active tab URL.";
      saveBtn.disabled = false;
      return;
    }
    const resp = await sendMsg({ type: "SAVE_MEMORY", note, url: tab.url, title: tab.title ?? tab.url });
    saveBtn.disabled = false;
    if (resp.ok) {
      statusLine.textContent = "Saved ✓";
      textarea.value = "";
      setTimeout(() => { root.toggleAttribute("hidden", true); statusLine.textContent = ""; }, 800);
    } else {
      statusLine.textContent = resp.error;
    }
  }

  return {
    root,
    toggle: () => {
      const hidden = root.toggleAttribute("hidden");
      if (!hidden) textarea.focus();
    },
  };
}
