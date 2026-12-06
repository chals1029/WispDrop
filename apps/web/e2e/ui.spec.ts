import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const verifyDir = fileURLToPath(new URL("../../../.verify", import.meta.url));
mkdirSync(verifyDir, { recursive: true });

async function waitWasmReady(page: Page) {
  await expect(page.getByTestId("wasm-status-badge")).toHaveText("WASM Ready");
}

async function waitPaired(page: Page) {
  await expect(page.getByTestId("status-pill")).toHaveAttribute("data-session-status", "paired");
  await expect(page.getByTestId("telemetry-route")).toHaveText(/^(Host LAN|PRFLX P2P)$/);
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
}

test("drives the full WispDrop UI across desktop and 390px mobile viewports and captures screenshots", async ({ browser, baseURL }) => {
  const senderContext = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
  const receiverContext = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
  // Exercise deterministic Blob download path independently of OS file picker.
  await receiverContext.addInitScript(() => Reflect.deleteProperty(window, "showSaveFilePicker"));

  const sender = await senderContext.newPage();
  const receiver = await receiverContext.newPage();

  await sender.goto("/");
  await waitWasmReady(sender);
  await expect(sender.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(sender.getByTestId("qr-plate")).toHaveAttribute("data-pair-link", /#r=[A-Z2-7]{6}&k=/);

  // Verify QR plate stays crisp #FFFFFF in dark mode
  const qrBgDark = await sender.getByTestId("qr-plate").evaluate(el => getComputedStyle(el).backgroundColor);
  expect(qrBgDark).toBe("rgb(255, 255, 255)");

  await sender.screenshot({ path: path.join(verifyDir, "desktop-dark-unpaired.png") });

  // Open QR scanner modal via Scan QR, verify Escape closes cleanly & restores focus
  await expect(sender.getByTestId("scan-qr-button")).toBeVisible();
  await sender.getByTestId("scan-qr-button").click();
  await expect(sender.getByTestId("qr-scanner-modal")).toBeVisible();
  await sender.keyboard.press("Escape");
  await expect(sender.getByTestId("qr-scanner-modal")).toBeHidden();
  await expect(sender.getByTestId("scan-qr-button")).toBeFocused();

  // Re-open QR scanner: headless Chromium reports camera unavailable -> "Paste Pair Link Instead" focuses join-input
  await sender.getByTestId("scan-qr-button").click();
  await expect(sender.getByTestId("qr-scanner-modal")).toBeVisible();
  await expect(sender.getByTestId("paste-link-instead-button")).toBeVisible();
  await sender.getByTestId("paste-link-instead-button").click();
  await expect(sender.getByTestId("qr-scanner-modal")).toBeHidden();
  await expect(sender.getByTestId("join-input")).toBeFocused();

  // Open Engine drawer, inspect, capture screenshot, then close with Escape
  await sender.getByTestId("engine-button").click();
  await expect(sender.getByTestId("engine-drawer")).toBeVisible();
  await expect(sender.getByTestId("engine-drawer")).toContainText("4-Stage Streaming Pipeline");
  await expect(sender.getByTestId("engine-drawer")).toContainText("v0.1.0");
  await sender.screenshot({ path: path.join(verifyDir, "desktop-dark-drawer.png") });
  await sender.keyboard.press("Escape");
  await expect(sender.getByTestId("engine-drawer")).toBeHidden();

  // Toggle to Alabaster Light and verify theme-color + QR white plate
  await sender.getByTestId("theme-toggle").click();
  await expect(sender.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(sender.locator('meta[name="theme-color"]').first()).toHaveAttribute("content", "#FFFFFF");
  const qrBgLight = await sender.getByTestId("qr-plate").evaluate(el => getComputedStyle(el).backgroundColor);
  expect(qrBgLight).toBe("rgb(255, 255, 255)");
  await sender.screenshot({ path: path.join(verifyDir, "desktop-light-unpaired.png") });

  // Toggle back to Obsidian Dark
  await sender.getByTestId("theme-toggle").click();
  await expect(sender.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(sender.locator('meta[name="theme-color"]').first()).toHaveAttribute("content", "#0D0D0D");

  // Mobile 390x844 unpaired dark & light checks + screenshots
  await sender.setViewportSize({ width: 390, height: 844 });
  await assertNoHorizontalOverflow(sender);
  await sender.screenshot({ path: path.join(verifyDir, "mobile-dark-390.png") });

  // Open & close QR scanner modal at 390x844 Dark with zero overflow
  await sender.getByTestId("scan-qr-button").click();
  await expect(sender.getByTestId("qr-scanner-modal")).toBeVisible();
  await assertNoHorizontalOverflow(sender);
  await sender.keyboard.press("Escape");
  await expect(sender.getByTestId("qr-scanner-modal")).toBeHidden();

  // Verify input >= 16px and interactive targets >= 44px on mobile
  const mobileMetrics = await sender.evaluate(() => {
    const input = document.querySelector<HTMLElement>('[data-testid="join-input"]');
    const textarea = document.querySelector<HTMLElement>('[data-testid="clipboard-input"]');
    const buttons = Array.from(document.querySelectorAll<HTMLElement>("button")).filter(
      el => el.offsetParent !== null,
    );
    return {
      inputFont: input ? parseFloat(getComputedStyle(input).fontSize) : 0,
      textareaFont: textarea ? parseFloat(getComputedStyle(textarea).fontSize) : 0,
      minButtonHeight: Math.min(...buttons.map(b => b.getBoundingClientRect().height)),
    };
  });
  expect(mobileMetrics.inputFont).toBeGreaterThanOrEqual(16);
  expect(mobileMetrics.textareaFont).toBeGreaterThanOrEqual(16);
  expect(mobileMetrics.minButtonHeight).toBeGreaterThanOrEqual(44);

  await sender.getByTestId("theme-toggle").click();
  await assertNoHorizontalOverflow(sender);
  await sender.screenshot({ path: path.join(verifyDir, "mobile-light-390.png") });

  // Open & close QR scanner modal at 390x844 Light with zero overflow
  await sender.getByTestId("scan-qr-button").click();
  await expect(sender.getByTestId("qr-scanner-modal")).toBeVisible();
  await assertNoHorizontalOverflow(sender);
  await sender.keyboard.press("Escape");
  await expect(sender.getByTestId("qr-scanner-modal")).toBeHidden();

  // Restore desktop dark on sender before pairing
  await sender.getByTestId("theme-toggle").click();
  await sender.setViewportSize({ width: 1440, height: 900 });

  // Pair receiver using the real Join form in the UI
  const pairLink = (await sender.getByTestId("qr-plate").getAttribute("data-pair-link"))!;
  await receiver.goto("/");
  await waitWasmReady(receiver);
  await receiver.getByTestId("join-input").fill(pairLink);
  await receiver.getByTestId("join-button").click();

  await Promise.all([waitPaired(sender), waitPaired(receiver)]);

  // Real multi-chunk file transfer with long filename + SHA-256 + LZ4 verification + Save
  const payload = Buffer.alloc(320_000, 65);
  let prng = 0x57_49_53_50;
  for (let i = 160_000; i < payload.length; i++) {
    prng ^= prng << 13;
    prng ^= prng >>> 17;
    prng ^= prng << 5;
    payload[i] = prng & 255;
  }
  const expectedHash = createHash("sha256").update(payload).digest("hex");
  const filename = "super_long_archive_name_2026_final_v99_signed.bin";

  await sender.getByTestId("file-input").setInputFiles({
    name: filename,
    mimeType: "application/octet-stream",
    buffer: payload,
  });

  await expect(receiver.getByTestId("transfer-row")).toHaveAttribute("data-transfer-status", "offered");
  await receiver.getByTestId("accept-transfer-button").click();

  await expect(sender.getByTestId("transfer-row")).toHaveAttribute("data-transfer-status", "verified");
  await expect(receiver.getByTestId("transfer-row")).toHaveAttribute("data-transfer-status", "verified");
  await expect(sender.getByTestId("transfer-sha256")).toHaveAttribute("data-sha256", expectedHash);
  await expect(receiver.getByTestId("transfer-sha256")).toHaveAttribute("data-sha256", expectedHash);

  const [download] = await Promise.all([
    receiver.waitForEvent("download"),
    receiver.getByTestId("save-transfer-button").click(),
  ]);
  const downloadedChunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) {
    downloadedChunks.push(chunk as Buffer);
  }
  expect(Buffer.concat(downloadedChunks).equals(payload)).toBe(true);

  // Queue a multi-file folder via folder-input -> streams verified .zip over WebRTC + Rust/WASM
  const folderRoot = path.join(verifyDir, "tmp-folder-e2e");
  const packDir = path.join(folderRoot, "beam-pack");
  const alphaContent = "WispDrop folder archive alpha 2026 — verified P2P";
  const betaContent = "Nested verified folder payload beta — zero cloud";
  rmSync(folderRoot, { recursive: true, force: true });
  mkdirSync(path.join(packDir, "nested"), { recursive: true });
  writeFileSync(path.join(packDir, "alpha.txt"), alphaContent, "utf8");
  writeFileSync(path.join(packDir, "nested", "beta.txt"), betaContent, "utf8");

  try {
    await expect(sender.getByTestId("select-folder-button")).toBeVisible();
    await sender.getByTestId("folder-input").setInputFiles(packDir);

    const senderZipRow = sender.getByTestId("transfer-row").filter({ hasText: "beam-pack.zip" });
    const receiverZipRow = receiver.getByTestId("transfer-row").filter({ hasText: "beam-pack.zip" });

    await expect(receiverZipRow).toHaveAttribute("data-transfer-status", "offered");
    await receiverZipRow.getByTestId("accept-transfer-button").click();

    await expect(senderZipRow).toHaveAttribute("data-transfer-status", "verified");
    await expect(receiverZipRow).toHaveAttribute("data-transfer-status", "verified");

    const [zipDownload] = await Promise.all([
      receiver.waitForEvent("download"),
      receiverZipRow.getByTestId("save-transfer-button").click(),
    ]);
    const zipChunks: Buffer[] = [];
    for await (const chunk of await zipDownload.createReadStream()) {
      zipChunks.push(chunk as Buffer);
    }
    const zipBytes = Buffer.concat(zipChunks);
    // Parse EOCD -> Central Directory -> Local Headers to assert exact member set & payloads
    const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
    const eocdOffset = zipBytes.length - 22;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const centralOffset = view.getUint32(eocdOffset + 16, true);
    expect(entryCount).toBe(2);

    const parsedMembers = new Map<string, string>();
    let cdPos = centralOffset;
    for (let i = 0; i < entryCount; i++) {
      expect(view.getUint32(cdPos, true)).toBe(0x02014b50);
      const nameLen = view.getUint16(cdPos + 28, true);
      const extraLen = view.getUint16(cdPos + 30, true);
      const commentLen = view.getUint16(cdPos + 32, true);
      const uncompressedSize = view.getUint32(cdPos + 24, true);
      const localOffset = view.getUint32(cdPos + 42, true);
      const memberName = zipBytes.subarray(cdPos + 46, cdPos + 46 + nameLen).toString("utf8");

      expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const memberContent = zipBytes.subarray(dataStart, dataStart + uncompressedSize).toString("utf8");
      parsedMembers.set(memberName, memberContent);
      cdPos += 46 + nameLen + extraLen + commentLen;
    }

    expect([...parsedMembers.keys()].sort()).toEqual(["alpha.txt", "nested/beta.txt"]);
    expect(parsedMembers.get("alpha.txt")).toBe(alphaContent);
    expect(parsedMembers.get("nested/beta.txt")).toBe(betaContent);
  } finally {
    rmSync(folderRoot, { recursive: true, force: true });
  }

  // Bidirectional clipboard beam
  await sender.getByTestId("clipboard-input").fill("WispDrop E2E verified clipboard 𠮷");
  await sender.getByTestId("beam-text-button").click();
  await expect(receiver.locator('[data-testid="clipboard-entry"][data-direction="receive"]')).toContainText(
    "WispDrop E2E verified clipboard 𠮷",
  );

  await receiver.getByTestId("clipboard-input").fill("Reply from peer ✓");
  await receiver.getByTestId("beam-text-button").click();
  await expect(sender.locator('[data-testid="clipboard-entry"][data-direction="receive"]')).toContainText(
    "Reply from peer ✓",
  );

  await expect(sender.getByTestId("telemetry-chunks")).toContainText("✓");
  await sender.screenshot({ path: path.join(verifyDir, "desktop-dark-paired.png") });

  // Verify zero horizontal overflow on 390px while paired with active transfer + clipboard entries
  await sender.setViewportSize({ width: 390, height: 844 });
  await assertNoHorizontalOverflow(sender);

  // Disconnect with retained transfer history, then generate a fresh pairing QR
  await sender.setViewportSize({ width: 1440, height: 900 });
  await sender.getByTestId("disconnect-button").click();
  await expect(sender.getByTestId("pairing-card")).toBeVisible();
  await expect(sender.getByTestId("transfer-row")).toHaveCount(2);
  await expect(sender.getByTestId("transfer-row").first()).toHaveAttribute("data-transfer-status", "verified");
  await expect(sender.getByTestId("transfer-row").nth(1)).toHaveAttribute("data-transfer-status", "verified");
  await sender.getByTestId("generate-qr-button").click();
  await expect(sender.getByTestId("qr-plate")).toHaveAttribute("data-pair-link", /#r=[A-Z2-7]{6}&k=/);

  await senderContext.close();
  await receiverContext.close();
});

test("pairs via manual SDP fallback in the UI when signaling relay is unreachable and transfers a verified file", async ({ browser, baseURL }) => {
  const left = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const right = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  await right.addInitScript(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  for (const context of [left, right]) {
    await context.routeWebSocket("ws://127.0.0.1:8787/**", ws => ws.close());
  }

  const offerPage = await left.newPage();
  const answerPage = await right.newPage();

  await offerPage.goto("/");
  await waitWasmReady(offerPage);
  await expect(offerPage.getByTestId("status-pill")).toHaveAttribute("data-session-status", "offline");
  await expect(offerPage.getByTestId("reconnect-button")).toBeVisible();
  const pairLink = (await offerPage.getByTestId("qr-plate").getAttribute("data-pair-link"))!;

  await answerPage.goto(pairLink);
  await waitWasmReady(answerPage);
  await expect(answerPage.getByTestId("status-pill")).toHaveAttribute("data-session-status", "offline");

  await offerPage.getByTestId("error-manual-sdp-button").click();
  await answerPage.getByTestId("error-manual-sdp-button").click();

  await expect(offerPage.getByTestId("manual-local-sdp")).toHaveValue(/"type":"offer"/);
  const offerSdp = await offerPage.getByTestId("manual-local-sdp").inputValue();
  await answerPage.getByTestId("manual-remote-sdp").fill(offerSdp);
  await answerPage.getByTestId("apply-remote-sdp").click();

  await expect(answerPage.getByTestId("manual-local-sdp")).toHaveValue(/"type":"answer"/);
  const answerSdp = await answerPage.getByTestId("manual-local-sdp").inputValue();
  await offerPage.getByTestId("manual-remote-sdp").fill(answerSdp);
  await offerPage.getByTestId("apply-remote-sdp").click();

  await Promise.all([waitPaired(offerPage), waitPaired(answerPage)]);
  await expect(offerPage.getByTestId("drop-well")).toBeVisible();
  await expect(answerPage.getByTestId("drop-well")).toBeVisible();

  const manualBytes = Buffer.from("manual-sdp-verified-payload-2026".repeat(2500));
  const manualHash = createHash("sha256").update(manualBytes).digest("hex");

  await offerPage.getByTestId("file-input").setInputFiles({
    name: "manual-verified.txt",
    mimeType: "text/plain",
    buffer: manualBytes,
  });

  await expect(answerPage.getByTestId("transfer-row")).toHaveAttribute("data-transfer-status", "offered");
  await answerPage.getByTestId("accept-transfer-button").click();

  await expect(offerPage.getByTestId("transfer-row")).toHaveAttribute("data-transfer-status", "verified");
  await expect(answerPage.getByTestId("transfer-row")).toHaveAttribute("data-transfer-status", "verified");
  await expect(answerPage.getByTestId("transfer-sha256")).toHaveAttribute("data-sha256", manualHash);

  await left.close();
  await right.close();
});
