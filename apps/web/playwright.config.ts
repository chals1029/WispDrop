import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  outputDir: "../../.verify/playwright",
  timeout: 45_000,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:5173", browserName: "chromium" },
  webServer: [
    { command: "node ../../scripts/dev-signaling.mjs", url: "http://127.0.0.1:8787/healthz" },
    { command: "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort", url: "http://127.0.0.1:5173" },
  ],
});
