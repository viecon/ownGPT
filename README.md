# ownGPT v2 — My Very Powerful Chatbot

Self-hosted AI chatbot with real tool execution, image understanding, long-term memory, and auto model routing.

## Features

- **Tool Use**: 6 tools (read/write files, E3 assignments, web search, calculator, time) via Gemini function calling
- **Multimodal**: Upload images for analysis via Gemini Vision
- **Long-term Memory**: Cross-session memory stored in IndexedDB, auto-summarized
- **Auto Routing**: Query classifier picks the best model (Flash Lite / Flash / GPT-4o-mini)
- **E3 Integration**: Query real NYCU E3 assignment data
- **Open Source**: Self-hosted, bring your own API keys

## Quick Start

```bash
# Install dependencies
bun install

# Start the gateway server (Terminal 1)
cd server && bun run index.ts

# Start the frontend (Terminal 2)
bun run dev
```

Open http://localhost:5173, enter your Gemini API Key, and start chatting.

## Environment Variables (optional)

| Variable | Description |
|----------|-------------|
| `BRAVE_API_KEY` | Brave Search API key for web search tool |
| `GITHUB_TOKEN` | GitHub personal access token for GPT-4o-mini routing |
| `WORKSPACE_DIR` | Custom workspace directory (default: `~/ownGPT-workspace`) |
| `E3_CLI_PATH` | Path to E3 CLI (default: auto-detected) |

## Architecture

```
Browser (Svelte 5)          Bun Server (:3131)          External
┌──────────────┐          ┌──────────────────┐      ┌──────────┐
│ Chat UI      │  POST    │ Gateway          │      │ Gemini   │
│ Tool Cards   │ ──────>  │ Tool Exec Loop   │ ───> │ API      │
│ Image Upload │ /api/chat│ Auto Router      │      │ (vision +│
│ Memory Panel │ <──────  │ Provider Switch  │      │ fn call) │
│ Route Badge  │  JSON    │                  │      ├──────────┤
└──────────────┘          │ Tools:           │      │ E3 CLI   │
                          │  read/write_file │      │ Brave    │
                          │  get_assignments │      │ GitHub   │
                          │  search_web      │      │ Models   │
                          │  calculate/time  │      └──────────┘
                          └──────────────────┘
```

## Tech Stack

- **Frontend**: Svelte 5, Vite, marked, DOMPurify, highlight.js
- **Backend**: Bun, TypeScript
- **AI**: Gemini API (OpenAI-compatible), GitHub Models (optional)
- **Storage**: IndexedDB (memory), localStorage (settings/sessions)

## Docs

- `docs/system-intro.html` — One-page system introduction (print to PDF)
- `docs/architecture.html` — Visual architecture diagram
