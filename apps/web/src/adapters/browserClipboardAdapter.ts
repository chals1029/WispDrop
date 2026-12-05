import type { ClipboardPort } from "./ports";

export class BrowserClipboardAdapter implements ClipboardPort {
  async readText(): Promise<string> {
    try { return await navigator.clipboard.readText(); }
    catch { throw new Error("Paste directly into the text field to beam clipboard text"); }
  }

  async writeText(text: string): Promise<void> {
    try { await navigator.clipboard.writeText(text); }
    catch { throw new Error("Select the text and copy it using your browser"); }
  }
}
