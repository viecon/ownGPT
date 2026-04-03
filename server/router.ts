/**
 * Auto-routing: classifies user queries and picks the best model.
 * Uses Gemini Flash Lite for classification, caches results by query hash.
 */

const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const CLASSIFIER_MODEL = "gemini-2.5-flash-lite";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
const GITHUB_MODELS_URL = "https://models.inference.ai.azure.com/chat/completions";

export interface RouteResult {
  model: string;
  rationale: string;
}

// Simple LRU cache (last 20 queries)
const cache = new Map<string, RouteResult>();
const MAX_CACHE = 20;

function hashQuery(query: string): string {
  // Simple hash for caching
  let hash = 0;
  for (let i = 0; i < query.length; i++) {
    hash = ((hash << 5) - hash + query.charCodeAt(i)) | 0;
  }
  return hash.toString(36);
}

const CLASSIFIER_PROMPT = `You are a query classifier. Given a user message, decide which AI model should handle it.
Respond ONLY with JSON: {"model": "flash-lite|flash|gpt4o-mini", "rationale": "one sentence why"}

Rules:
- "flash-lite": ONLY for simple greetings like "hi", "hello", "你好", one-word answers, or "what time is it"
- "flash": ANY question that requires explanation, comparison, analysis, reasoning, math, science, history, or detailed answers. This is the DEFAULT for most questions.
- "gpt4o-mini": code generation, debugging, writing code

When in doubt, ALWAYS choose "flash". Only use "flash-lite" for trivially simple messages.`;

export async function classifyAndRoute(apiKey: string, userQuery: string, _requestedModel: string): Promise<RouteResult> {
  if (!userQuery.trim()) {
    return { model: "gemini-2.5-flash", rationale: "Empty query, using default" };
  }

  const key = hashQuery(userQuery.toLowerCase().trim());
  if (cache.has(key)) return cache.get(key)!;

  try {
    const res = await fetch(GEMINI_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: CLASSIFIER_MODEL,
        messages: [
          { role: "system", content: CLASSIFIER_PROMPT },
          { role: "user", content: userQuery.slice(0, 200) }, // Truncate for speed
        ],
        temperature: 0,
        max_tokens: 100,
        stream: false,
      }),
    });

    if (!res.ok) throw new Error(`Classifier failed: ${res.status}`);

    const data = await res.json() as any;
    const text = data.choices?.[0]?.message?.content || "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON in classifier response");

    const parsed = JSON.parse(jsonMatch[0]);
    const modelKey = parsed.model || "flash";
    const rationale = parsed.rationale || "Classified by AI";

    // Map to actual model IDs
    let model: string;
    switch (modelKey) {
      case "flash-lite":
        model = "gemini-2.5-flash-lite";
        break;
      case "gpt4o-mini":
        if (GITHUB_TOKEN) {
          model = "gpt-4o-mini"; // Will be routed through GitHub Models
        } else {
          model = "gemini-2.5-flash";
        }
        break;
      case "flash":
      default:
        model = "gemini-2.5-flash";
        break;
    }

    const result: RouteResult = {
      model,
      rationale: modelKey === "gpt4o-mini" && !GITHUB_TOKEN
        ? `${rationale} (GitHub Models unavailable, using Gemini)`
        : rationale,
    };

    // Cache it
    if (cache.size >= MAX_CACHE) {
      const firstKey = cache.keys().next().value;
      if (firstKey !== undefined) cache.delete(firstKey);
    }
    cache.set(key, result);

    return result;
  } catch {
    // Fallback: use default model
    return { model: "gemini-2.5-flash", rationale: "Classifier unavailable, using default" };
  }
}

/**
 * Get provider URL and headers based on model.
 * For GitHub Models (gpt-4o-mini), route through Azure endpoint.
 */
export function getProviderConfig(model: string, apiKey: string): { url: string; headers: Record<string, string> } {
  if (model === "gpt-4o-mini" && GITHUB_TOKEN) {
    return {
      url: GITHUB_MODELS_URL,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GITHUB_TOKEN}`,
      },
    };
  }

  return {
    url: GEMINI_API_URL,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
  };
}
