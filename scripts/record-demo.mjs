/**
 * ownGPT v2 Demo Video Recorder — iOS Layout Version
 * New UI: top nav + settings sheet + sessions drawer
 */

import { chromium } from "playwright";
import { resolve, dirname } from "path";
import { existsSync, readdirSync, renameSync, unlinkSync } from "fs";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_URL = "http://localhost:5174";
const STUDENT_ID = "113550076";
const OUTPUT_DIR = resolve(__dirname, "..", "docs");
const CLAUDE_KEY = process.env.ANTHROPIC_API_KEY || "";
const GEMINI_KEY = process.env.GEMINI_API_KEY || "";

if (!CLAUDE_KEY || !GEMINI_KEY) {
  console.error("Set ANTHROPIC_API_KEY and GEMINI_API_KEY env vars");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function scrollToBottom(page) {
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => { const c = document.querySelector(".chat-messages"); if (c) c.scrollTop = c.scrollHeight; });
    await sleep(300);
  }
  await sleep(500);
}

async function scrollSlowly(page, steps = 4) {
  const info = await page.evaluate(() => {
    const c = document.querySelector(".chat-messages");
    if (!c) return { remaining: 0 };
    return { remaining: c.scrollHeight - c.scrollTop - c.clientHeight };
  });
  if (info.remaining <= 0) return;
  const step = info.remaining / steps;
  for (let i = 0; i < steps; i++) {
    await page.evaluate((s) => { const c = document.querySelector(".chat-messages"); if (c) c.scrollBy({ top: s, behavior: "smooth" }); }, step);
    await sleep(1200);
  }
  await scrollToBottom(page);
}

async function showSub(page, text, ms = 3000) {
  await page.evaluate((t) => {
    let el = document.getElementById("demo-sub");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-sub";
      el.style.cssText = "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.75);color:#fff;padding:10px 24px;border-radius:12px;font-size:16px;font-family:-apple-system,system-ui,sans-serif;z-index:999999;text-align:center;max-width:85%;line-height:1.5;transition:opacity 0.3s;backdrop-filter:blur(8px);";
      document.body.appendChild(el);
    }
    el.textContent = t;
    el.style.opacity = "1";
  }, text);
  await sleep(ms);
}

async function hideSub(page) {
  await page.evaluate(() => { const el = document.getElementById("demo-sub"); if (el) el.style.opacity = "0"; });
  await sleep(400);
}

async function waitDone(page, timeout = 90000) {
  try {
    await page.waitForFunction(() => {
      const btn = document.querySelector("#sendBtn");
      return btn && btn.textContent?.trim() === "送出";
    }, { timeout });
  } catch { console.log("  (timeout)"); }
  await sleep(1000);
  await scrollToBottom(page);
}

async function typeAndSend(page, text) {
  const input = await page.$(".chat-input-row input[type='text']");
  if (input) await input.fill(text);
  await sleep(500);
  await page.click("#sendBtn");
}

async function openSettings(page) {
  const btn = await page.$('button[aria-label="設定"]');
  if (btn) { await btn.click(); await sleep(600); }
}

async function closeSettings(page) {
  // Click the "完成" button or the overlay
  const done = await page.$('.sheet-header button');
  if (done) { await done.click(); await sleep(400); }
}

async function openSessions(page) {
  const btn = await page.$('button[aria-label="會話列表"]');
  if (btn) { await btn.click(); await sleep(600); }
}

async function closeSessions(page) {
  const overlay = await page.$('.overlay');
  if (overlay) { await overlay.click(); await sleep(400); }
}

async function main() {
  console.log("Recording demo...");
  readdirSync(OUTPUT_DIR).filter(f => f.endsWith(".webm")).forEach(f => { try { unlinkSync(resolve(OUTPUT_DIR, f)); } catch {} });

  const browser = await chromium.launch({ channel: "msedge", headless: false, args: ["--no-sandbox"] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: OUTPUT_DIR, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();

  // ═══ 1: Title ═══
  console.log("1: Title");
  await page.goto(APP_URL);
  await sleep(2000);
  await showSub(page, "ownGPT v2 — Tool Use / Multimodal / Memory / Auto Routing", 4000);
  await showSub(page, "支援 Claude (Anthropic) 和 Gemini (Google) 雙 Provider", 3000);
  await hideSub(page);

  // ═══ 2: Open Settings & Configure Claude ═══
  console.log("2: Configure Claude");
  await showSub(page, "開啟設定，選擇 Claude Provider");
  await openSettings(page);
  await sleep(1000);

  // Fill settings in the sheet
  await page.selectOption('.sheet-body #provider', 'claude');
  await sleep(400);
  await page.fill('.sheet-body #apiKey', CLAUDE_KEY);
  await sleep(400);
  await page.selectOption('.sheet-body #model', 'claude-haiku-4-5');
  await sleep(400);

  // Click save
  const saveBtn = await page.$('.sheet-body button.secondary');
  if (saveBtn) await saveBtn.click();
  await sleep(1000);
  await closeSettings(page);
  await sleep(500);
  await showSub(page, "✓ Claude Haiku 4.5 已設定");
  await sleep(2000);
  await hideSub(page);

  // ═══ 3: Tool Use — E3 Assignments ═══
  console.log("3: Tool Use — E3");
  await showSub(page, "Feature 1: Tool Use — 查詢 NYCU E3 真實作業資料");
  await sleep(2000);
  await typeAndSend(page, "幫我查一下我有什麼作業要交？");
  console.log("  waiting...");
  await waitDone(page, 120000);
  await showSub(page, "✓ 呼叫 get_assignments 工具，取得真實 E3 作業列表");
  await scrollSlowly(page);
  await sleep(3000);
  await hideSub(page);

  // ═══ 4: Tool Chaining ═══
  console.log("4: Tool chain");
  await showSub(page, "Tool Chaining — 查時間 + 寫入檔案");
  await sleep(1500);
  await typeAndSend(page, "現在幾點？把時間寫到 time.txt");
  console.log("  waiting...");
  await waitDone(page, 120000);
  await showSub(page, "✓ get_current_time → write_file 串聯成功");
  await scrollToBottom(page);
  await sleep(3000);
  await hideSub(page);

  // ═══ 5: Image Upload (Multimodal) ═══
  console.log("5: Image upload");
  await showSub(page, "Feature 2: Multimodal — 上傳圖片並分析");
  await sleep(2000);
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400; canvas.height = 300;
    const ctx = canvas.getContext("2d");
    const sky = ctx.createLinearGradient(0, 0, 0, 200);
    sky.addColorStop(0, "#1a1a4e"); sky.addColorStop(1, "#ff7e5f");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, 400, 200);
    ctx.fillStyle = "#FFD700"; ctx.beginPath(); ctx.arc(320, 160, 40, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#2d5a27"; ctx.fillRect(0, 200, 400, 100);
    ctx.fillStyle = "#4a4a6a"; ctx.beginPath(); ctx.moveTo(0, 200); ctx.lineTo(100, 80); ctx.lineTo(200, 200); ctx.fill();
    ctx.fillStyle = "#5a5a7a"; ctx.beginPath(); ctx.moveTo(120, 200); ctx.lineTo(250, 60); ctx.lineTo(380, 200); ctx.fill();
    canvas.toBlob(blob => {
      const file = new File([blob], "sunset.png", { type: "image/png" });
      const dt = new DataTransfer(); dt.items.add(file);
      const input = document.querySelector('input[type="file"][accept="image/*"]');
      if (input) { input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); }
    }, "image/png");
  });
  await sleep(2000);
  await showSub(page, "已上傳圖片，請 Claude 分析");
  await typeAndSend(page, "這張圖片畫了什麼？描述細節");
  console.log("  waiting...");
  await waitDone(page, 120000);
  await showSub(page, "✓ Claude Vision 分析圖片內容");
  await scrollSlowly(page);
  await sleep(3000);
  await hideSub(page);

  // ═══ 6: Memory (save while Claude session has all the content) ═══
  console.log("6: Memory");
  await showSub(page, "Feature 4: Long-term Memory — 跨會話記憶");
  await sleep(2000);

  await showSub(page, "儲存當前 Claude 對話記憶（包含作業、工具、圖片分析）");
  const memBtn = await page.$('button:has-text("存記憶")');
  if (memBtn) await memBtn.click();
  await sleep(10000);
  await scrollToBottom(page);
  await showSub(page, "✓ 記憶已儲存到 IndexedDB");
  await sleep(2000);
  await hideSub(page);

  // New session + recall
  await showSub(page, "開新會話，測試記憶回憶");
  await openSessions(page);
  await sleep(1000);
  const newSessionBtn = await page.$('.drawer-header button');
  if (newSessionBtn) await newSessionBtn.click();
  await sleep(800);
  await closeSessions(page);
  await sleep(800);

  await typeAndSend(page, "我上次問了你哪些問題？幫我回顧一下");
  console.log("  waiting...");
  await waitDone(page, 90000);
  await showSub(page, "✓ 成功回憶：作業查詢、時間工具、圖片分析");
  await scrollSlowly(page);
  await sleep(3000);
  await hideSub(page);

  // Memory panel
  const brainBtn = await page.$('button:has-text("🧠")');
  if (brainBtn) {
    await showSub(page, "記憶管理面板 — 可查看、刪除記憶");
    await brainBtn.click();
    await sleep(4000);
    await hideSub(page);
    // Close memory panel by clicking the button again
    const brainBtn2 = await page.$('button:has-text("🧠")');
    if (brainBtn2) await brainBtn2.click();
    await sleep(500);
  }

  // ═══ 7: Auto Routing (switch to Gemini) ═══
  console.log("7: Auto Routing");
  await showSub(page, "Feature 3: Auto Routing — 切換 Gemini 展示自動模型選擇");
  await sleep(2000);

  await openSettings(page);
  await sleep(500);
  await page.selectOption('.sheet-body #provider', 'gemini');
  await sleep(300);
  await page.fill('.sheet-body #apiKey', GEMINI_KEY);
  await sleep(300);
  const saveBtn2 = await page.$('.sheet-body button.secondary');
  if (saveBtn2) await saveBtn2.click();
  await sleep(1000);
  await closeSettings(page);
  await hideSub(page);

  // Simple → Flash Lite
  await showSub(page, "簡單問題 → 自動路由到 Flash Lite");
  await typeAndSend(page, "你好！");
  await waitDone(page);
  await scrollToBottom(page);
  await sleep(2500);
  await hideSub(page);

  // Complex → Flash
  await showSub(page, "複雜問題 → 自動路由到 Flash");
  await typeAndSend(page, "比較 bubble sort 和 merge sort 的時間複雜度");
  console.log("  waiting...");
  await waitDone(page, 90000);
  await showSub(page, "✓ Routing Badge 顯示不同模型與路由原因");
  await scrollSlowly(page);
  await sleep(3000);
  await hideSub(page);

  // ═══ 8: Sessions Drawer ═══
  console.log("8: Sessions drawer");
  await showSub(page, "會話管理 — 可切換、新增、刪除會話");
  await openSessions(page);
  await sleep(3000);
  await closeSessions(page);
  await hideSub(page);

  // ═══ 9: Architecture ═══
  console.log("9: Architecture");
  const archPath = resolve(OUTPUT_DIR, "architecture.html").replace(/\\/g, "/");
  await page.goto("file:///" + archPath);
  await page.keyboard.press("Escape");
  await sleep(1500);
  await showSub(page, "系統架構：Svelte 5 + Bun Gateway + Claude/Gemini 雙 Provider");
  await sleep(5000);

  await showSub(page, `ownGPT v2 — ${STUDENT_ID} | NYCU 生成式AI概論 HW2`, 4000);
  await hideSub(page);
  await sleep(1000);

  // ═══ Done ═══
  console.log("Closing...");
  await page.close();
  await context.close();
  await browser.close();

  await sleep(2000);
  const files = readdirSync(OUTPUT_DIR).filter(f => f.endsWith(".webm"));
  if (files.length > 0) {
    const latest = files.sort().pop();
    const src = resolve(OUTPUT_DIR, latest);
    const dst = resolve(OUTPUT_DIR, `${STUDENT_ID}.webm`);
    if (existsSync(dst)) try { unlinkSync(dst); } catch {}
    renameSync(src, dst);
    console.log(`\nVideo saved: ${dst}`);
  }
}

main().catch(console.error);
