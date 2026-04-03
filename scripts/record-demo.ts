/**
 * ownGPT v2 Demo Video Recorder
 * Uses Playwright with recordVideo to capture the full demo flow.
 * Run: bun run scripts/record-demo.ts
 * Prerequisites: bun gateway (port 3131) + vite dev (port 5174) running
 */

import { chromium, type Browser } from "playwright";
import { resolve } from "path";
import { existsSync, renameSync } from "fs";

const APP_URL = "http://localhost:5174";
const STUDENT_ID = "113550076";
const OUTPUT_DIR = resolve(import.meta.dir, "..", "docs");
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || "";
const GEMINI_KEY = process.env.GEMINI_API_KEY || "";

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForResponse(page: any, timeout = 60000) {
  // Wait for loading to finish (button text changes from "思考中..." back to "送出")
  await page.waitForFunction(
    () => {
      const btn = document.querySelector("#sendBtn");
      return btn && btn.textContent?.trim() === "送出";
    },
    { timeout },
  );
  await sleep(1500); // Let the UI settle
}

async function main() {
  console.log("Starting demo recording...");

  const browser = await chromium.launch({
    channel: "msedge",
    headless: false,
    args: ["--no-sandbox"],
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: {
      dir: OUTPUT_DIR,
      size: { width: 1280, height: 720 },
    },
  });

  const page = await context.newPage();

  // ── Scene 1: Open the app ──────────────────────────────────────────
  console.log("Scene 1: Opening app...");
  await page.goto(APP_URL);
  await sleep(2000);

  // ── Scene 2: Configure — select Claude provider and enter API key ──
  console.log("Scene 2: Configuring Claude provider...");
  await page.selectOption("#provider", "claude");
  await sleep(500);
  await page.fill("#apiKey", ANTHROPIC_KEY);
  await sleep(500);
  await page.selectOption("#model", "claude-sonnet-4-5-20250514");
  await sleep(500);

  // Save settings
  await page.click("button:has-text('儲存設定')");
  await sleep(1500);

  // ── Scene 3: Tool Use — ask about assignments ──────────────────────
  console.log("Scene 3: Tool use — E3 assignments...");
  await page.fill('input[placeholder="輸入你的問題..."]', "我這週有什麼作業要交？幫我列出來並寫一份讀書計畫存到 study-plan.md");
  await sleep(1000);
  await page.click("#sendBtn");
  console.log("  Waiting for response (tool calls)...");
  await waitForResponse(page, 120000);
  await sleep(3000); // Let user see the tool call cards

  // ── Scene 4: Basic chat — show routing ─────────────────────────────
  console.log("Scene 4: Basic chat with routing...");
  await page.fill('input[placeholder="輸入你的問題..."]', "你好，今天天氣如何？");
  await sleep(800);
  await page.click("#sendBtn");
  await waitForResponse(page);
  await sleep(2000);

  // ── Scene 5: Complex question — different routing ──────────────────
  console.log("Scene 5: Complex question...");
  await page.fill('input[placeholder="輸入你的問題..."]', "請解釋 transformer 架構中 self-attention 的數學原理，並用 Python 寫一個簡單的實作");
  await sleep(800);
  await page.click("#sendBtn");
  console.log("  Waiting for complex response...");
  await waitForResponse(page, 120000);
  await sleep(3000);

  // ── Scene 6: Image upload ──────────────────────────────────────────
  console.log("Scene 6: Image understanding...");
  // Create a simple test image (a small colored rectangle)
  // We'll use a data URL approach — create a canvas image via page script
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 200;
    const ctx = canvas.getContext("2d")!;
    // Draw a simple scene
    ctx.fillStyle = "#87CEEB";
    ctx.fillRect(0, 0, 200, 200);
    ctx.fillStyle = "#228B22";
    ctx.fillRect(0, 140, 200, 60);
    ctx.fillStyle = "#FFD700";
    ctx.beginPath();
    ctx.arc(160, 40, 25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#8B4513";
    ctx.fillRect(90, 80, 20, 60);
    ctx.fillStyle = "#228B22";
    ctx.beginPath();
    ctx.arc(100, 70, 30, 0, Math.PI * 2);
    ctx.fill();

    // Convert to blob and trigger file input
    canvas.toBlob((blob) => {
      const file = new File([blob!], "test-image.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('input[type="file"][accept="image/*"]') as HTMLInputElement;
      if (input) {
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }, "image/png");
  });
  await sleep(1500);

  await page.fill('input[placeholder="描述這張圖片..."]', "這張圖片裡面有什麼？");
  await sleep(800);
  await page.click("#sendBtn");
  console.log("  Waiting for vision response...");
  await waitForResponse(page, 120000);
  await sleep(3000);

  // ── Scene 7: Memory — save and recall ──────────────────────────────
  console.log("Scene 7: Memory — saving session...");
  await page.click("button:has-text('存記憶')");
  await sleep(5000); // Wait for memory summarization

  // Create new session
  await page.click("button:has-text('+ 新會話')");
  await sleep(1000);

  // Ask about previous conversation
  await page.fill('input[placeholder="輸入你的問題..."]', "我們上次聊了什麼？");
  await sleep(800);
  await page.click("#sendBtn");
  console.log("  Waiting for memory recall...");
  await waitForResponse(page, 60000);
  await sleep(3000);

  // Show memory panel
  await page.click("button:has-text('🧠')");
  await sleep(3000);

  // ── Scene 8: Show architecture diagram ─────────────────────────────
  console.log("Scene 8: Architecture diagram...");
  await page.goto("file:///" + resolve(OUTPUT_DIR, "architecture.html").replace(/\\/g, "/"));
  await sleep(5000);

  // ── Done ───────────────────────────────────────────────────────────
  console.log("Recording complete. Closing browser...");
  await page.close();
  await context.close();
  await browser.close();

  // Find and rename the video file
  await sleep(2000);
  const { readdirSync } = await import("fs");
  const files = readdirSync(OUTPUT_DIR).filter((f: string) => f.endsWith(".webm"));
  if (files.length > 0) {
    const latest = files.sort().pop()!;
    const src = resolve(OUTPUT_DIR, latest);
    const dst = resolve(OUTPUT_DIR, `${STUDENT_ID}.webm`);
    renameSync(src, dst);
    console.log(`Video saved: ${dst}`);
    console.log(`Note: Playwright saves as .webm. You may need to convert to .mp4:`);
    console.log(`  ffmpeg -i ${dst} -c:v libx264 ${resolve(OUTPUT_DIR, STUDENT_ID + ".mp4")}`);
    console.log(`  Or just rename to .mp4 — most players handle it.`);
  } else {
    console.log("Warning: No video file found. Check OUTPUT_DIR.");
  }
}

main().catch(console.error);
