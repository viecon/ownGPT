/**
 * ownGPT v2 — Screenshot test for each feature
 * Tests all HW2 requirements before recording the final video.
 */

import { chromium } from "playwright";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_URL = "http://localhost:5174";
const SHOTS_DIR = resolve(__dirname, "..", "docs", "test-shots");
const CLAUDE_KEY = process.env.ANTHROPIC_API_KEY || "";

import { mkdirSync, existsSync } from "fs";
if (!existsSync(SHOTS_DIR)) mkdirSync(SHOTS_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForResponse(page, timeout = 90000) {
  try {
    await page.waitForFunction(() => {
      const btn = document.querySelector("#sendBtn");
      return btn && btn.textContent?.trim() === "送出";
    }, { timeout });
  } catch { console.log("  (timeout)"); }
  await sleep(1500);
}

async function scrollToBottom(page) {
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { const c = document.querySelector(".chat-messages"); if (c) c.scrollTop = c.scrollHeight; });
    await sleep(300);
  }
  await sleep(500);
}

async function shot(page, name) {
  await page.screenshot({ path: resolve(SHOTS_DIR, `${name}.png`), fullPage: false });
  console.log(`  Screenshot: ${name}.png`);
}

async function main() {
  const browser = await chromium.launch({ channel: "msedge", headless: false, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  // ── Test 1: Load app ──
  console.log("Test 1: Load app");
  await page.goto(APP_URL);
  await sleep(2000);
  await shot(page, "01-app-loaded");

  // ── Test 2: Configure Claude ──
  console.log("Test 2: Configure Claude provider");
  await page.selectOption("#provider", "claude");
  await sleep(300);
  await page.fill("#apiKey", CLAUDE_KEY);
  await sleep(300);
  await page.selectOption("#model", "claude-haiku-4-5");
  await sleep(300);
  await page.click("button:has-text('儲存設定')");
  await sleep(1500);
  await shot(page, "02-claude-configured");

  // ── Test 3: Tool use — get_current_time ──
  console.log("Test 3: Tool use (get_current_time)");
  await page.fill("input[type='text']", "現在幾點了？");
  await page.click("#sendBtn");
  await waitForResponse(page);
  await scrollToBottom(page);
  await shot(page, "03-tool-time");

  // Check if tool call card is visible
  const toolCard = await page.$(".tool-call-card");
  console.log("  Tool card visible:", !!toolCard);

  // Check routing badge
  const routeBadge = await page.$(".routing-badge");
  const routeText = routeBadge ? await routeBadge.textContent() : null;
  console.log("  Route badge:", routeText);

  // ── Test 4: Tool use — get_assignments ──
  console.log("Test 4: Tool use (E3 assignments)");
  await page.fill("input[type='text']", "我有什麼作業要交？");
  await page.click("#sendBtn");
  await waitForResponse(page, 120000);
  await scrollToBottom(page);
  await shot(page, "04-tool-assignments");

  // ── Test 5: Auto routing — simple vs complex ──
  console.log("Test 5: Auto routing (simple question)");
  await page.fill("input[type='text']", "你好！");
  await page.click("#sendBtn");
  await waitForResponse(page);
  await scrollToBottom(page);
  await shot(page, "05-routing-simple");

  // ── Test 6: Image upload ──
  console.log("Test 6: Image upload");
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 300; canvas.height = 200;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#87CEEB"; ctx.fillRect(0, 0, 300, 200);
    ctx.fillStyle = "#228B22"; ctx.fillRect(0, 140, 300, 60);
    ctx.fillStyle = "#FFD700"; ctx.beginPath(); ctx.arc(240, 40, 30, 0, Math.PI * 2); ctx.fill();
    canvas.toBlob((blob) => {
      const file = new File([blob], "test.png", { type: "image/png" });
      const dt = new DataTransfer(); dt.items.add(file);
      const input = document.querySelector('input[type="file"][accept="image/*"]');
      if (input) { input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); }
    }, "image/png");
  });
  await sleep(1500);
  await shot(page, "06-image-pending");

  await page.fill("input[type='text']", "這是什麼圖？");
  await page.click("#sendBtn");
  await waitForResponse(page, 120000);
  await scrollToBottom(page);
  await shot(page, "07-image-response");

  // ── Test 7: Memory save ──
  console.log("Test 7: Memory save");
  await page.click("button:has-text('存記憶')");
  await sleep(8000);
  await scrollToBottom(page);
  await shot(page, "08-memory-saved");

  // ── Test 8: Memory recall (new session) ──
  console.log("Test 8: Memory recall");
  await page.click("button:has-text('+ 新會話')");
  await sleep(1000);
  await page.fill("input[type='text']", "我們上次聊了什麼？");
  await page.click("#sendBtn");
  await waitForResponse(page);
  await scrollToBottom(page);
  await shot(page, "09-memory-recall");

  // Show memory panel
  const brainBtn = await page.$("button:has-text('🧠')");
  if (brainBtn) { await brainBtn.click(); await sleep(2000); }
  await shot(page, "10-memory-panel");

  // ── Test 9: Architecture page ──
  console.log("Test 9: Architecture diagram");
  const archPath = resolve(__dirname, "..", "docs", "architecture.html").replace(/\\/g, "/");
  await page.goto("file:///" + archPath);
  await page.keyboard.press("Escape");
  await sleep(2000);
  await shot(page, "11-architecture");

  console.log("\nAll tests done! Check docs/test-shots/ for screenshots.");
  await browser.close();
}

main().catch(e => { console.error("FAILED:", e.message); process.exit(1); });
