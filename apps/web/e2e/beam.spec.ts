import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const fixture = "/e2e/fixture.html";

async function paired(page: Page) {
  await expect(page.getByTestId("session")).toHaveText("paired");
  await expect(page.getByTestId("route")).toHaveText("host");
  await expect(page.getByTestId("wasm")).toHaveText("ready");
}

test("authenticates real WASM peers, verifies a multi-window download and beams Unicode in both directions", async ({ browser, baseURL }) => {
  const sender = await browser.newContext({ baseURL });
  const receiver = await browser.newContext({ baseURL });
  // Exercise the bounded Blob adapter independently of the host OS save picker.
  await receiver.addInitScript(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  const offer = await sender.newPage();
  const answer = await receiver.newPage();
  const requests: string[] = [];
  const signaling: string[] = [];
  for (const page of [offer, answer]) {
    page.on("request", request => requests.push(request.url()));
    page.on("websocket", socket => {
      requests.push(socket.url());
      if (new URL(socket.url()).port === "8787") {
        socket.on("framesent", frame => signaling.push(String(frame.payload)));
      }
    });
  }
  await offer.goto(fixture);
  await expect(offer.getByTestId("pair-link")).toHaveAttribute("href", /#r=/);
  const pairLink = (await offer.getByTestId("pair-link").getAttribute("href"))!;
  await answer.goto(pairLink);
  await Promise.all([paired(offer), paired(answer)]);
  expect(new URL(answer.url()).hash).toBe("");

  const marker = "clipboard marker 𠮷 🌫️";
  const bytes = Buffer.alloc(2_260_000, 65);
  let state = 0x57_49_53_50;
  for (let offset = 1_130_000; offset < bytes.length; offset++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[offset] = state & 255;
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  await offer.getByLabel("File").setInputFiles({ name: "beam.bin", mimeType: "application/octet-stream", buffer: bytes });
  await expect(answer.getByTestId("transfer")).toHaveText("offered");
  await expect(offer.getByTestId("transfer")).not.toHaveText("verified");
  await answer.getByRole("button", { name: "Accept" }).click();
  await expect(offer.getByTestId("transfer")).toHaveText("verified");
  await expect(answer.getByTestId("transfer")).toHaveText("verified");
  await expect(answer.getByTestId("sha256")).toHaveText(hash);
  await expect(offer.getByTestId("sha256")).toHaveText(hash);
  const [download] = await Promise.all([answer.waitForEvent("download"), answer.getByRole("button", { name: "Save" }).click()]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
  expect(Number(await answer.getByTestId("verified-chunks").textContent())).toBeGreaterThan(32);

  for (const [from, to, text] of [[offer, answer, marker], [answer, offer, "回信 ✓"]] as const) {
    await from.getByLabel("Text", { exact: true }).fill(text);
    await from.getByRole("button", { name: "Beam text" }).click();
    await expect(to.locator('[data-direction="receive"]')).toHaveText(text);
  }
  const params = new URLSearchParams(new URL(pairLink).hash.slice(1));
  const key = params.get("k")!;
  const relay = "ws://127.0.0.1:8787/v1/rooms/" + params.get("r");
  expect(requests.filter(value => new URL(value).port === "8787").sort()).toEqual([
    relay + "?role=initiator", relay + "?role=responder",
  ]);
  expect(signaling.map(text => JSON.parse(text).type)).toEqual(expect.arrayContaining(["offer", "answer"]));
  for (const text of [...requests, ...signaling]) {
    expect(text.includes(key) || text.includes(marker) || text.includes("#r=")).toBe(false);
  }
  await sender.close();
  await receiver.close();
});

test("pairs through gathered manual SDP when the signaling relay is unreachable", async ({ browser, baseURL }) => {
  const left = await browser.newContext({ baseURL });
  const right = await browser.newContext({ baseURL });
  for (const context of [left, right]) await context.routeWebSocket("ws://127.0.0.1:8787/**", ws => ws.close());
  const offer = await left.newPage();
  const answer = await right.newPage();
  await offer.goto(fixture);
  await expect(offer.getByTestId("session")).toHaveText("offline");
  await expect(offer.getByTestId("pair-link")).toHaveAttribute("href", /#r=/);
  await answer.goto((await offer.getByTestId("pair-link").getAttribute("href"))!);
  await expect(answer.getByTestId("session")).toHaveText("offline");
  await offer.getByRole("button", { name: "Use manual" }).click();
  await answer.getByRole("button", { name: "Use manual" }).click();
  await expect(offer.getByTestId("description")).toHaveText(/"type":"offer"/);
  await answer.getByLabel("Remote SDP").fill((await offer.getByTestId("description").textContent())!);
  await expect(answer.getByTestId("description")).toHaveText(/"type":"answer"/);
  await offer.getByLabel("Remote SDP").fill((await answer.getByTestId("description").textContent())!);
  await Promise.all([paired(offer), paired(answer)]);
  await offer.getByLabel("Text", { exact: true }).fill("manual ✓");
  await offer.getByRole("button", { name: "Beam text" }).click();
  await expect(answer.locator('[data-direction="receive"]')).toHaveText("manual ✓");
  await left.close();
  await right.close();
});
