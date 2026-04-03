/**
 * ownGPT v2 — Long-term Memory Module
 * Uses IndexedDB to store conversation summaries across sessions.
 * Simple substring search for recall (no embeddings).
 */

const DB_NAME = "ownGPT-memory";
const DB_VERSION = 1;
const STORE_NAME = "memories";
const MAX_INJECT_MEMORIES = 5;
const MAX_INJECT_TOKENS = 500; // rough char-based approximation (1 token ≈ 4 chars)
const MAX_INJECT_CHARS = MAX_INJECT_TOKENS * 4;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
        store.createIndex("timestamp", "timestamp", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveMemory(summary) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).add({
      summary,
      timestamp: Date.now(),
      createdAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllMemories() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).index("timestamp").getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

export async function deleteMemory(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getRecentMemories() {
  const all = await getAllMemories();
  // Return the N most recent, sorted newest first
  return all.sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_INJECT_MEMORIES);
}

export async function searchMemories(query) {
  const all = await getAllMemories();
  const lower = query.toLowerCase();
  return all.filter((m) => m.summary.toLowerCase().includes(lower));
}

export async function buildMemorySystemPrompt() {
  const recent = await getRecentMemories();
  if (recent.length === 0) return "";

  let prompt = "\n\n[Long-term Memory — facts from previous sessions]\n";
  let totalChars = 0;

  for (const mem of recent) {
    if (totalChars + mem.summary.length > MAX_INJECT_CHARS) break;
    prompt += `- ${mem.summary}\n`;
    totalChars += mem.summary.length;
  }

  return prompt;
}

export function buildSummarizationPrompt(messages) {
  const conversation = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      let text = `${m.role}: ${m.content}`;
      if (m.imagePreview) text += " [user uploaded an image]";
      if (m.toolCalls && m.toolCalls.length > 0) {
        text += ` [tools used: ${m.toolCalls.map(t => t.name).join(", ")}]`;
      }
      return text;
    })
    .join("\n")
    .slice(0, 3000);

  return `Summarize the key facts, user preferences, and important information from this conversation in under 200 words. Focus on things that would be useful to remember in future conversations. Include what tools were used and whether images were uploaded. Write in bullet points.

Conversation:
${conversation}`;
}
