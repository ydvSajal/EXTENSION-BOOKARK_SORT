export interface Settings {
  geminiKey: string;
  openrouterKey: string;
  chatModel: string;
  rerankEnabled: boolean;
  enrichExcludeFolders: string[];
}

const DEFAULTS: Settings = {
  geminiKey: "",
  openrouterKey: "",
  chatModel: "nvidia/nemotron-3-ultra-550b-a55b:free",
  rerankEnabled: false,
  enrichExcludeFolders: [],
};

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored } as Settings;
}

export async function setSettings(patch: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(patch);
}
