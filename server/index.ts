/**
 * ownGPT v2 — Bun Gateway Server
 * Supports Gemini and Claude (Anthropic) APIs.
 * Intercepts function calls, executes tools locally.
 * Dual-mode: buffers during tool loop, returns final text response.
 */

import { classifyAndRoute, type RouteResult } from "./router";

const PORT = 3131;
const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const MAX_TOOL_TURNS = 3;
const WORKSPACE_DIR = process.env.WORKSPACE_DIR || `${process.env.HOME || process.env.USERPROFILE}/ownGPT-workspace`;
const E3_CLI_PATH = process.env.E3_CLI_PATH || "C:\\Users\\twsha\\Desktop\\E3 plugin\\packages\\cli\\dist\\bin\\e3.js";
const BRAVE_API_KEY = process.env.BRAVE_API_KEY || "";

import { mkdirSync, existsSync, readFileSync, writeFileSync } from "fs";
import { resolve, normalize } from "path";
if (!existsSync(WORKSPACE_DIR)) mkdirSync(WORKSPACE_DIR, { recursive: true });

// ── Tool Definitions ───────────────────────────────────────────────────

// OpenAI/Gemini format
const TOOLS_OPENAI = [
  { type: "function" as const, function: { name: "read_file", description: "Read a file from the workspace directory", parameters: { type: "object", properties: { path: { type: "string", description: "Relative path within the workspace" } }, required: ["path"] } } },
  { type: "function" as const, function: { name: "write_file", description: "Write content to a file in the workspace directory", parameters: { type: "object", properties: { path: { type: "string", description: "Relative path within the workspace" }, content: { type: "string", description: "File content to write" } }, required: ["path", "content"] } } },
  { type: "function" as const, function: { name: "get_assignments", description: "Get unsubmitted assignments from NYCU E3 learning platform", parameters: { type: "object", properties: {}, required: [] } } },
  { type: "function" as const, function: { name: "search_web", description: "Search the web for information", parameters: { type: "object", properties: { query: { type: "string", description: "Search query" } }, required: ["query"] } } },
  { type: "function" as const, function: { name: "get_current_time", description: "Get the current date and time", parameters: { type: "object", properties: {}, required: [] } } },
  { type: "function" as const, function: { name: "calculate", description: "Evaluate a math expression", parameters: { type: "object", properties: { expression: { type: "string", description: "Math expression to evaluate" } }, required: ["expression"] } } },
];

// Anthropic/Claude format
const TOOLS_ANTHROPIC = TOOLS_OPENAI.map((t) => ({
  name: t.function.name,
  description: t.function.description,
  input_schema: t.function.parameters,
}));

// ── Tool Execution ─────────────────────────────────────────────────────

function sandboxPath(relativePath: string): string {
  const resolved = resolve(WORKSPACE_DIR, relativePath);
  const normalized = normalize(resolved);
  if (!normalized.startsWith(normalize(WORKSPACE_DIR))) {
    throw new Error(`Path traversal blocked: ${relativePath}`);
  }
  return normalized;
}

async function executeTool(name: string, args: Record<string, any>): Promise<string> {
  switch (name) {
    case "read_file": {
      const filePath = sandboxPath(args.path);
      if (!existsSync(filePath)) return JSON.stringify({ error: `File not found: ${args.path}` });
      return readFileSync(filePath, "utf-8");
    }
    case "write_file": {
      const filePath = sandboxPath(args.path);
      const dir = resolve(filePath, "..");
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(filePath, args.content, "utf-8");
      return JSON.stringify({ success: true, path: filePath });
    }
    case "get_assignments": {
      try {
        const proc = Bun.spawn(["node", E3_CLI_PATH, "assignments", "--json"], {
          stdout: "pipe", stderr: "pipe",
          cwd: resolve(E3_CLI_PATH, "../../../.."),
        });
        const stdout = await new Response(proc.stdout).text();
        const stderr = await new Response(proc.stderr).text();
        await proc.exited;
        if (proc.exitCode !== 0) {
          return JSON.stringify({ error: `E3 CLI failed: ${stderr.trim() || "unknown error"}` });
        }
        const jsonMatch = stdout.match(/\[[\s\S]*\]/);
        return jsonMatch ? jsonMatch[0] : JSON.stringify({ error: "No assignment data returned" });
      } catch (e: any) {
        return JSON.stringify({ error: `E3 CLI unavailable: ${e.message}` });
      }
    }
    case "search_web": {
      if (!BRAVE_API_KEY) return JSON.stringify({ error: "BRAVE_API_KEY not set." });
      try {
        const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(args.query)}&count=5`, {
          headers: { "X-Subscription-Token": BRAVE_API_KEY, Accept: "application/json" },
        });
        if (!res.ok) return JSON.stringify({ error: `Brave Search failed: ${res.status}` });
        const data = await res.json() as any;
        return JSON.stringify((data.web?.results || []).slice(0, 5).map((r: any) => ({ title: r.title, url: r.url, description: r.description })));
      } catch (e: any) {
        return JSON.stringify({ error: `Search failed: ${e.message}` });
      }
    }
    case "get_current_time":
      return JSON.stringify({ datetime: new Date().toISOString(), local: new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }), timezone: "Asia/Taipei" });
    case "calculate": {
      try {
        const expr = args.expression.replace(/[^0-9+\-*/().%\s^]/g, "");
        const result = Function(`"use strict"; return (${expr})`)();
        return JSON.stringify({ expression: args.expression, result });
      } catch (e: any) {
        return JSON.stringify({ error: `Calculation failed: ${e.message}` });
      }
    }
    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

// ── Provider Abstraction ───────────────────────────────────────────────

interface ChatMessage {
  role: string;
  content: string | any[];
  tool_call_id?: string;
}

interface ToolCallResult {
  id: string;
  name: string;
  arguments: string;
}

interface LLMResponse {
  content: string | null;
  tool_calls: ToolCallResult[] | null;
  usage: any;
}

// --- Gemini (OpenAI-compatible) ---

async function callGemini(apiKey: string, messages: ChatMessage[], model: string, temperature: number, topP: number, maxTokens: number): Promise<LLMResponse> {
  const res = await fetch(GEMINI_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, temperature, top_p: topP, max_tokens: maxTokens, stream: false, tools: TOOLS_OPENAI }),
  });
  if (!res.ok) throw new Error(`Gemini error (${res.status}): ${await res.text()}`);
  const data = await res.json() as any;
  const choice = data.choices?.[0];
  return {
    content: choice?.message?.content || null,
    tool_calls: choice?.message?.tool_calls?.map((tc: any) => ({ id: tc.id, name: tc.function.name, arguments: tc.function.arguments })) || null,
    usage: data.usage || null,
  };
}

function appendGeminiToolResult(messages: ChatMessage[], response: LLMResponse, toolCall: ToolCallResult, result: string): ChatMessage[] {
  // Gemini OpenAI-compat requires the assistant message to include tool_calls array
  const assistantMsg: any = {
    role: "assistant",
    content: response.content || null,
    tool_calls: (response.tool_calls || []).map((tc) => ({
      id: tc.id,
      type: "function",
      function: { name: tc.name, arguments: tc.arguments },
    })),
  };
  const toolResultMsg: any = {
    role: "tool",
    content: result,
    tool_call_id: toolCall.id,
  };
  return [...messages, assistantMsg, toolResultMsg];
}

// --- Claude (Anthropic) ---

function convertToAnthropicMessages(messages: ChatMessage[]): { system: string; messages: any[] } {
  let system = "";
  const anthropicMsgs: any[] = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      system += (typeof msg.content === "string" ? msg.content : "") + "\n";
      continue;
    }
    if (msg.role === "tool") {
      // Anthropic expects tool results as user messages with tool_result content
      anthropicMsgs.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: msg.tool_call_id, content: msg.content }],
      });
      continue;
    }
    if (msg.role === "user") {
      if (Array.isArray(msg.content) && msg.content.some((p: any) => p.type === "tool_result")) {
        // Already in Anthropic tool_result format — pass through as-is
        anthropicMsgs.push({ role: "user", content: msg.content });
      } else {
        const contentParts: any[] = [];
        if (typeof msg.content === "string") {
          contentParts.push({ type: "text", text: msg.content });
        } else if (Array.isArray(msg.content)) {
          for (const part of msg.content) {
            if (part.type === "text") {
              contentParts.push({ type: "text", text: part.text });
            } else if (part.type === "image_url" && part.image_url?.url) {
              const match = part.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
              if (match) {
                contentParts.push({ type: "image", source: { type: "base64", media_type: match[1], data: match[2] } });
              }
            }
          }
        }
        anthropicMsgs.push({ role: "user", content: contentParts });
      }
      continue;
    }
    if (msg.role === "assistant") {
      if (Array.isArray(msg.content) && msg.content.some((p: any) => p.type === "tool_use")) {
        // Already in Anthropic tool_use format — pass through as-is
        anthropicMsgs.push({ role: "assistant", content: msg.content });
      } else if (!msg.tool_call_id) {
        anthropicMsgs.push({ role: "assistant", content: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content) });
      }
    }
  }

  return { system: system.trim(), messages: anthropicMsgs };
}

async function callClaude(apiKey: string, messages: ChatMessage[], model: string, temperature: number, maxTokens: number): Promise<LLMResponse> {
  const { system, messages: anthropicMsgs } = convertToAnthropicMessages(messages);

  const body: any = {
    model,
    max_tokens: maxTokens,
    temperature,
    messages: anthropicMsgs,
    tools: TOOLS_ANTHROPIC,
  };
  if (system) body.system = system;

  const res = await fetch(ANTHROPIC_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Claude error (${res.status}): ${await res.text()}`);
  const data = await res.json() as any;

  let textContent = "";
  const toolCalls: ToolCallResult[] = [];

  for (const block of data.content || []) {
    if (block.type === "text") textContent += block.text;
    if (block.type === "tool_use") {
      toolCalls.push({ id: block.id, name: block.name, arguments: JSON.stringify(block.input) });
    }
  }

  return {
    content: textContent || null,
    tool_calls: toolCalls.length > 0 ? toolCalls : null,
    usage: data.usage ? { prompt_tokens: data.usage.input_tokens, completion_tokens: data.usage.output_tokens, total_tokens: (data.usage.input_tokens || 0) + (data.usage.output_tokens || 0) } : null,
  };
}

function appendClaudeToolResults(messages: ChatMessage[], assistantResponse: LLMResponse, executedTools: Array<{ tc: ToolCallResult; result: string }>): ChatMessage[] {
  // Claude expects: one assistant message with all tool_use blocks, then one user message with all tool_results
  const assistantContent: any[] = [];
  if (assistantResponse.content) assistantContent.push({ type: "text", text: assistantResponse.content });
  for (const tc of assistantResponse.tool_calls || []) {
    assistantContent.push({ type: "tool_use", id: tc.id, name: tc.name, input: JSON.parse(tc.arguments) });
  }

  const toolResults = executedTools.map(({ tc, result }) => ({
    type: "tool_result", tool_use_id: tc.id, content: result,
  }));

  return [
    ...messages,
    { role: "assistant", content: assistantContent } as any,
    { role: "user", content: toolResults } as any,
  ];
}

// ── Unified Request Handler ────────────────────────────────────────────

async function handleChat(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const body = await req.json() as any;
  const apiKey = body.apiKey || "";
  const provider = body.provider || "gemini"; // "gemini" | "claude"
  if (!apiKey) return jsonResponse({ error: "Missing apiKey" }, 400);

  let messages: ChatMessage[] = body.messages || [];
  const temperature = body.temperature ?? 1;
  const topP = body.top_p ?? 0.95;
  const maxTokens = body.max_tokens ?? 2048;
  const requestedModel = body.model || (provider === "claude" ? "claude-sonnet-4-6" : "gemini-2.5-flash");

  // Auto-routing
  let routeResult: RouteResult;
  const hasImage = messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p: any) => p.type === "image_url" || p.type === "image" || p.inline_data),
  );

  if (provider === "claude") {
    // For Claude, skip Gemini-based classifier — use the requested model directly
    routeResult = { model: requestedModel, rationale: "User selected model" };
  } else if (hasImage) {
    routeResult = { model: "gemini-2.5-flash", rationale: "Image detected, using vision model" };
  } else {
    const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
    const userText = typeof lastUserMsg?.content === "string" ? lastUserMsg.content : "";
    routeResult = await classifyAndRoute(apiKey, userText, requestedModel);
  }

  const model = routeResult.model;
  const collectedToolCalls: Array<{ name: string; args: any; result: string; id: string }> = [];

  // Tool execution loop
  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    let response: LLMResponse;

    if (provider === "claude") {
      response = await callClaude(apiKey, messages, model, temperature, maxTokens);
    } else {
      response = await callGemini(apiKey, messages, model, temperature, topP, maxTokens);
    }

    if (!response.tool_calls || response.tool_calls.length === 0) {
      return jsonResponse({
        content: response.content,
        usage: response.usage,
        tool_calls: collectedToolCalls.length > 0 ? collectedToolCalls : undefined,
        route: routeResult,
      });
    }

    // Execute all tools first, then append results
    const turnResults: Array<{ tc: ToolCallResult; result: string }> = [];
    for (const tc of response.tool_calls) {
      const args = JSON.parse(tc.arguments);
      const result = await executeTool(tc.name, args);
      collectedToolCalls.push({ name: tc.name, args, result, id: tc.id });
      turnResults.push({ tc, result });
    }

    if (provider === "claude") {
      messages = appendClaudeToolResults(messages, response, turnResults);
    } else {
      // Gemini: append one assistant msg + one tool result per call
      for (const { tc, result } of turnResults) {
        messages = appendGeminiToolResult(messages, response, tc, result);
      }
    }
  }

  return jsonResponse({
    content: "Tool call limit reached. Here's what was found so far.",
    tool_calls: collectedToolCalls,
    route: routeResult,
  });
}

// ── Helpers ────────────────────────────────────────────────────────────

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}

// ── Server ─────────────────────────────────────────────────────────────

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/chat") return handleChat(req);
    if (url.pathname === "/health") return jsonResponse({ status: "ok", workspace: WORKSPACE_DIR });
    return new Response("Not found", { status: 404, headers: corsHeaders() });
  },
});

console.log(`ownGPT gateway running on http://localhost:${PORT}`);
console.log(`Workspace: ${WORKSPACE_DIR}`);
console.log(`Providers: Gemini + Claude (Anthropic)`);
