<script>
    import { onMount, tick } from "svelte";
    import { marked } from "marked";
    import DOMPurify from "dompurify";
    import hljs from "highlight.js/lib/core";
    import bash from "highlight.js/lib/languages/bash";
    import css from "highlight.js/lib/languages/css";
    import javascript from "highlight.js/lib/languages/javascript";
    import json from "highlight.js/lib/languages/json";
    import markdown from "highlight.js/lib/languages/markdown";
    import plaintext from "highlight.js/lib/languages/plaintext";
    import python from "highlight.js/lib/languages/python";
    import svelte from "highlight.js/lib/languages/xml";
    import typescript from "highlight.js/lib/languages/typescript";

    const SETTINGS_KEY = "own-chatgpt-settings";
    const SESSIONS_KEY = "own-chatgpt-sessions";
    const GEMINI_API_URL =
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
    const GEMINI_API_KEY_HINT = "AIza...";
    const GEMINI_MODELS = [
        {
            label: "Gemini 2.5 Flash",
            id: "gemini-2.5-flash",
        },
        {
            label: "Gemini 3 Flash",
            id: "gemini-3-flash-preview",
        },
        {
            label: "Gemini 2.5 Flash Lite",
            id: "gemini-2.5-flash-lite",
        },
        {
            label: "Gemini 3.1 Flash Lite",
            id: "gemini-3.1-flash-lite",
        },
    ];
    const GEMINI_MODEL_IDS = GEMINI_MODELS.map((modelOption) => modelOption.id);
    const REASONING_OPTIONS = ["default", "none", "low", "medium", "high"];

    hljs.registerLanguage("bash", bash);
    hljs.registerLanguage("sh", bash);
    hljs.registerLanguage("css", css);
    hljs.registerLanguage("javascript", javascript);
    hljs.registerLanguage("js", javascript);
    hljs.registerLanguage("json", json);
    hljs.registerLanguage("markdown", markdown);
    hljs.registerLanguage("md", markdown);
    hljs.registerLanguage("plaintext", plaintext);
    hljs.registerLanguage("text", plaintext);
    hljs.registerLanguage("python", python);
    hljs.registerLanguage("py", python);
    hljs.registerLanguage("svelte", svelte);
    hljs.registerLanguage("html", svelte);
    hljs.registerLanguage("xml", svelte);
    hljs.registerLanguage("typescript", typescript);
    hljs.registerLanguage("ts", typescript);

    marked.setOptions({
        gfm: true,
        breaks: true,
    });

    marked.use({
        renderer: {
            code({ text, lang }) {
                const normalizedLanguage = (lang || "plaintext")
                    .trim()
                    .toLowerCase();
                const safeLanguage = hljs.getLanguage(normalizedLanguage)
                    ? normalizedLanguage
                    : "plaintext";
                const highlighted = hljs.highlight(text, {
                    language: safeLanguage,
                    ignoreIllegals: true,
                }).value;

                return `
                    <div class="code-block">
                        <div class="code-block-header">
                            <span>${safeLanguage}</span>
                            <button class="code-copy-button" type="button">Copy</button>
                        </div>
                        <pre><code class="hljs language-${safeLanguage}">${highlighted}</code></pre>
                    </div>
                `;
            },
        },
    });

    let nextMessageId = 1;
    let persistTimer = null;
    let currentAbortController = null;

    let apiKey = "";
    let model = GEMINI_MODEL_IDS[0];
    let systemPrompt = "";
    let temperature = 1.0;
    let topP = 0.95;
    let maxTokens = 2048;
    let reasoningEffort = "default";
    let userInput = "";
    let loading = false;
    let sessionSearchQuery = "";
    let activeSearchIndex = -1;
    let editingMessageId = null;
    let editingDraft = "";

    let sessions = [];
    let activeSessionId = "";
    let messages = [];
    let chatContainer;
    let importFileInput;

    function createSessionId() {
        return `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    }

    function createMessage(role, content, meta = {}) {
        const id = nextMessageId;
        nextMessageId += 1;
        return { id, role, content, createdAt: Date.now(), ...meta };
    }

    function cloneMessages(source) {
        return source.map((message) => ({ ...message }));
    }

    function createRequestConfigSnapshot() {
        return {
            model: model.trim() || GEMINI_MODEL_IDS[0],
            temperature: Number(temperature),
            topP: Number(topP),
            maxTokens: Number(maxTokens),
            reasoningEffort,
        };
    }

    function normalizeUsage(rawUsage) {
        if (!rawUsage || typeof rawUsage !== "object") return null;

        const promptTokens = Number(
            rawUsage.prompt_tokens ??
                rawUsage.promptTokens ??
                rawUsage.input_tokens ??
                rawUsage.inputTokens ??
                0,
        );
        const completionTokens = Number(
            rawUsage.completion_tokens ??
                rawUsage.completionTokens ??
                rawUsage.output_tokens ??
                rawUsage.outputTokens ??
                0,
        );
        const totalTokens = Number(
            rawUsage.total_tokens ??
                rawUsage.totalTokens ??
                promptTokens + completionTokens,
        );

        if (
            !Number.isFinite(promptTokens) &&
            !Number.isFinite(completionTokens) &&
            !Number.isFinite(totalTokens)
        ) {
            return null;
        }

        return {
            promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
            completionTokens: Number.isFinite(completionTokens)
                ? completionTokens
                : 0,
            totalTokens: Number.isFinite(totalTokens)
                ? totalTokens
                : promptTokens + completionTokens,
        };
    }

    function deriveSessionTitle(sourceMessages) {
        const firstUser = sourceMessages.find(
            (message) => message.role === "user",
        );
        if (!firstUser || !firstUser.content.trim()) {
            return "新會話";
        }

        const text = firstUser.content.trim().replace(/\s+/g, " ");
        return text.length > 20 ? `${text.slice(0, 20)}...` : text;
    }

    function schedulePersistSessions() {
        if (persistTimer) {
            clearTimeout(persistTimer);
        }

        persistTimer = setTimeout(() => {
            localStorage.setItem(
                SESSIONS_KEY,
                JSON.stringify({
                    activeSessionId,
                    sessions,
                }),
            );
            persistTimer = null;
        }, 160);
    }

    function syncActiveSession() {
        if (!activeSessionId) return;

        sessions = sessions.map((session) =>
            session.id === activeSessionId
                ? {
                      ...session,
                      title: deriveSessionTitle(messages),
                      updatedAt: Date.now(),
                      messages: cloneMessages(messages),
                  }
                : session,
        );

        schedulePersistSessions();
    }

    async function scrollToBottom(behavior = "auto") {
        await tick();

        if (!chatContainer) return;

        chatContainer.scrollTo({
            top: chatContainer.scrollHeight,
            behavior,
        });
    }

    function loadSessions() {
        const raw = localStorage.getItem(SESSIONS_KEY);

        if (!raw) {
            const initialSession = {
                id: createSessionId(),
                title: "新會話",
                updatedAt: Date.now(),
                messages: [],
            };
            sessions = [initialSession];
            activeSessionId = initialSession.id;
            messages = cloneMessages(initialSession.messages);
            schedulePersistSessions();
            return;
        }

        try {
            const parsed = JSON.parse(raw);
            const loadedSessions = Array.isArray(parsed?.sessions)
                ? parsed.sessions
                : [];

            if (loadedSessions.length === 0) {
                throw new Error("empty sessions");
            }

            sessions = loadedSessions.map((session, index) => {
                const sessionMessages = Array.isArray(session.messages)
                    ? session.messages
                          .filter(
                              (message) =>
                                  message &&
                                  typeof message.content === "string" &&
                                  ["user", "assistant", "system"].includes(
                                      message.role,
                                  ),
                          )
                          .map((message) => ({
                              id: Number.isFinite(message.id)
                                  ? message.id
                                  : nextMessageId++,
                              role: message.role,
                              content: message.content,
                              createdAt:
                                  Number(message.createdAt) || Date.now(),
                              requestConfig:
                                  message.requestConfig &&
                                  typeof message.requestConfig === "object"
                                      ? { ...message.requestConfig }
                                      : null,
                              usage: normalizeUsage(message.usage),
                              finishReason:
                                  typeof message.finishReason === "string"
                                      ? message.finishReason
                                      : "",
                          }))
                    : [];

                return {
                    id:
                        typeof session.id === "string" && session.id.length > 0
                            ? session.id
                            : `legacy_${index}_${createSessionId()}`,
                    title:
                        typeof session.title === "string" &&
                        session.title.length > 0
                            ? session.title
                            : deriveSessionTitle(sessionMessages),
                    updatedAt: Number(session.updatedAt) || Date.now(),
                    messages:
                        sessionMessages.length > 0
                            ? sessionMessages
                            : [],
                };
            });

            const maxMessageId = sessions
                .flatMap((session) => session.messages)
                .reduce((maxId, message) => Math.max(maxId, message.id), 0);
            nextMessageId = Math.max(nextMessageId, maxMessageId + 1);

            activeSessionId = sessions.some(
                (session) => session.id === parsed.activeSessionId,
            )
                ? parsed.activeSessionId
                : sessions[0].id;

            const activeSession = sessions.find(
                (session) => session.id === activeSessionId,
            );
            messages = cloneMessages(activeSession?.messages || []);
        } catch {
            const fallbackSession = {
                id: createSessionId(),
                title: "新會話",
                updatedAt: Date.now(),
                messages: [],
            };
            sessions = [fallbackSession];
            activeSessionId = fallbackSession.id;
            messages = cloneMessages(fallbackSession.messages);
            schedulePersistSessions();
        }
    }

    function normalizeSavedModel(savedModel) {
        const legacyModels = [
            "gpt-4o-mini",
            "gpt-4.1-mini",
            "gpt-4.1",
            "openai/gpt-4o-mini",
            "openai/gpt-4o",
            "openai/gpt-4.1-mini",
            "openai/gpt-4.1",
            "meta/Llama-3.3-70B-Instruct",
            "mistral-ai/Mistral-large-2411",
            "gemini-2.0-flash",
            "gemini-2.5-pro",
            "gemini-3-flash",
        ];

        if (legacyModels.includes(savedModel)) {
            return GEMINI_MODEL_IDS[0];
        }

        return GEMINI_MODEL_IDS.includes(savedModel)
            ? savedModel
            : GEMINI_MODEL_IDS[0];
    }

    function normalizeModelSelection() {
        if (!GEMINI_MODEL_IDS.includes(model)) {
            model = GEMINI_MODEL_IDS[0];
        }
    }

    function loadSettings() {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (!raw) return;

        try {
            const settings = JSON.parse(raw);
            apiKey = settings.apiKey || "";
            model = normalizeSavedModel(settings.model || GEMINI_MODEL_IDS[0]);
            systemPrompt = settings.systemPrompt || "";
            temperature = Number.isFinite(settings.temperature)
                ? settings.temperature
                : 1;
            topP = Number.isFinite(settings.topP) ? settings.topP : 0.95;
            maxTokens = Number.isFinite(settings.maxTokens)
                ? settings.maxTokens
                : 2048;
            reasoningEffort = REASONING_OPTIONS.includes(
                settings.reasoningEffort,
            )
                ? settings.reasoningEffort
                : "default";
        } catch {
            addSystemMessage("設定讀取失敗，已使用預設值。");
        }
    }

    function saveSettings() {
        localStorage.setItem(
            SETTINGS_KEY,
            JSON.stringify({
                apiKey: apiKey.trim(),
                model: model.trim() || GEMINI_MODEL_IDS[0],
                systemPrompt: systemPrompt.trim(),
                temperature: Number(temperature),
                topP: Number(topP),
                maxTokens: Number(maxTokens),
                reasoningEffort,
            }),
        );
        addSystemMessage("設定已儲存。");
    }

    function addMessage(role, content, meta = {}) {
        const message = createMessage(role, content, meta);
        messages = [...messages, message];
        syncActiveSession();
        scrollToBottom(role === "assistant" ? "auto" : "smooth");
        return message.id;
    }

    function updateMessageContent(messageId, content) {
        messages = messages.map((message) =>
            message.id === messageId ? { ...message, content } : message,
        );
        syncActiveSession();
        scrollToBottom("auto");
    }

    function updateMessageMeta(messageId, patch) {
        messages = messages.map((message) =>
            message.id === messageId ? { ...message, ...patch } : message,
        );
        syncActiveSession();
    }

    function addSystemMessage(content) {
        addMessage("system", content);
    }

    function clearConversation() {
        messages = [];
        addSystemMessage("對話已清空。");
    }

    function createNewSession() {
        if (loading) return;

        const newSession = {
            id: createSessionId(),
            title: "新會話",
            updatedAt: Date.now(),
            messages: [],
        };

        sessions = [newSession, ...sessions];
        activeSessionId = newSession.id;
        messages = cloneMessages(newSession.messages);
        userInput = "";
        cancelEditingMessage();
        clearSessionSearch();
        schedulePersistSessions();
    }

    function switchSession(sessionId) {
        if (loading || sessionId === activeSessionId) return;

        const target = sessions.find((session) => session.id === sessionId);
        if (!target) return;

        activeSessionId = sessionId;
        messages = cloneMessages(target.messages);
        userInput = "";
        cancelEditingMessage();
        clearSessionSearch();
        schedulePersistSessions();
    }

    function deleteSession(sessionId) {
        if (loading) return;

        if (sessions.length <= 1) {
            messages = [];
            syncActiveSession();
            return;
        }

        const remaining = sessions.filter(
            (session) => session.id !== sessionId,
        );
        sessions = remaining;

        if (activeSessionId === sessionId) {
            activeSessionId = remaining[0].id;
            messages = cloneMessages(remaining[0].messages);
        }

        schedulePersistSessions();
    }

    function buildApiMessages() {
        const payloadMessages = messages
            .filter(
                (message) =>
                    (message.role === "user" || message.role === "assistant") &&
                    message.content.trim().length > 0,
            )
            .map((message) => ({
                role: message.role,
                content: message.content,
            }));

        if (systemPrompt.trim()) {
            payloadMessages.unshift({
                role: "system",
                content: systemPrompt.trim(),
            });
        }

        return payloadMessages;
    }

    function buildGeminiHeaders(apiKeyValue) {
        return {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKeyValue}`,
        };
    }

    function buildRequestPayload() {
        const payload = {
            model: model.trim() || GEMINI_MODEL_IDS[0],
            temperature: Number(temperature),
            top_p: Number(topP),
            max_tokens: Number(maxTokens),
            stream: true,
            stream_options: {
                include_usage: true,
            },
            messages: buildApiMessages(),
        };

        if (reasoningEffort !== "default") {
            payload.reasoning_effort = reasoningEffort;
        }

        return payload;
    }

    function isAbortError(error) {
        return error?.name === "AbortError";
    }

    async function streamAssistantReply(assistantMessageId) {
        const key = apiKey.trim();

        if (!key) {
            throw new Error("請先輸入 API Key。");
        }

        currentAbortController = new AbortController();

        const response = await fetch(GEMINI_API_URL, {
            method: "POST",
            headers: buildGeminiHeaders(key),
            body: JSON.stringify(buildRequestPayload()),
            signal: currentAbortController.signal,
        });

        if (!response.ok) {
            let detail = "";
            let code = "";
            try {
                const data = await response.json();
                code = data.error?.code || "";
                detail = data.error?.message || data.message || JSON.stringify(data);
            } catch {
                detail = await response.text();
            }

            if (code === "not_found" || code === "invalid_argument") {
                detail = `${detail}。請確認模型與生成參數是否支援目前的 Gemini OpenAI 相容 API。`;
            }

            throw new Error(`API 請求失敗 (${response.status}): ${detail}`);
        }

        if (!response.body) {
            throw new Error("目前瀏覽器不支援串流回覆。");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let fullText = "";
        let finalUsage = null;
        let finalFinishReason = "";

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line.startsWith("data:")) continue;

                const payload = line.slice(5).trim();
                if (!payload || payload === "[DONE]") continue;

                try {
                    const parsed = JSON.parse(payload);
                    let delta = "";
                    const usage = normalizeUsage(parsed.usage);
                    const finishReason =
                        parsed.choices?.[0]?.finish_reason ||
                        parsed.choices?.[0]?.finishReason ||
                        "";

                    if (parsed.choices?.[0]?.delta?.content) {
                        delta = parsed.choices[0].delta.content;
                    } else if (parsed.choices?.[0]?.content?.parts?.[0]?.text) {
                        delta = parsed.choices[0].content.parts[0].text;
                    } else if (parsed.choices?.[0]?.message?.content) {
                        delta = parsed.choices[0].message.content;
                    } else if (typeof parsed.content === "string") {
                        delta = parsed.content;
                    }

                    if (delta) {
                        fullText += delta;
                        updateMessageContent(assistantMessageId, fullText);
                    }

                    if (usage) {
                        finalUsage = usage;
                        updateMessageMeta(assistantMessageId, {
                            usage: finalUsage,
                        });
                    }

                    if (finishReason) {
                        finalFinishReason = finishReason;
                        updateMessageMeta(assistantMessageId, {
                            finishReason: finalFinishReason,
                        });
                    }
                } catch {
                    // Skip malformed stream chunks.
                }
            }
        }

        if (!fullText.trim()) {
            throw new Error("API 回傳內容為空，請確認模型或參數設定。");
        }

        return {
            content: fullText,
            usage: finalUsage,
            finishReason: finalFinishReason,
        };
    }

    async function requestAssistantReply() {
        loading = true;
        const assistantMessageId = addMessage("assistant", "", {
            requestConfig: createRequestConfigSnapshot(),
            usage: null,
            finishReason: "",
        });

        try {
            await streamAssistantReply(assistantMessageId);
        } catch (error) {
            if (isAbortError(error)) {
                const partial = messages.find(
                    (message) => message.id === assistantMessageId,
                );
                if (!partial?.content.trim()) {
                    messages = messages.filter(
                        (message) => message.id !== assistantMessageId,
                    );
                    syncActiveSession();
                }
                addSystemMessage("已停止生成。");
                return;
            }

            messages = messages.filter(
                (message) => message.id !== assistantMessageId,
            );
            syncActiveSession();
            addSystemMessage(
                error instanceof Error ? error.message : "未知錯誤",
            );
        } finally {
            currentAbortController = null;
            loading = false;
        }
    }

    async function handleSubmit(event) {
        event.preventDefault();

        const text = userInput.trim();
        if (!text || loading) return;

        addMessage("user", text);
        userInput = "";
        await requestAssistantReply();
    }

    async function regenerateLastReply() {
        if (loading) return;

        const lastUserIndex = [...messages]
            .map((message, index) => ({ message, index }))
            .reverse()
            .find(({ message }) => message.role === "user")?.index;

        if (lastUserIndex === undefined) {
            addSystemMessage("目前沒有可重新生成的使用者訊息。");
            return;
        }

        messages = messages.slice(0, lastUserIndex + 1);
        syncActiveSession();
        await requestAssistantReply();
    }

    function stopGeneration() {
        currentAbortController?.abort();
    }

    async function copyText(content, successMessage) {
        try {
            await navigator.clipboard.writeText(content);
            addSystemMessage(successMessage);
        } catch {
            addSystemMessage("複製失敗，請確認瀏覽器權限。");
        }
    }

    async function copyMessage(content) {
        await copyText(content, "訊息已複製到剪貼簿。");
    }

    function normalizeSearchText(value) {
        return value.trim().toLowerCase();
    }

    function messageMatchesSearch(message) {
        const keyword = normalizeSearchText(sessionSearchQuery);
        if (!keyword) return false;

        return message.content.toLowerCase().includes(keyword);
    }

    function getMatchingMessageIds() {
        return messages
            .filter((message) => messageMatchesSearch(message))
            .map((message) => message.id);
    }

    function getSearchResultLabel() {
        const matchingIds = getMatchingMessageIds();
        if (!sessionSearchQuery.trim()) return "輸入關鍵字搜尋目前會話";
        if (matchingIds.length === 0) return "找不到符合結果";

        const currentIndex =
            activeSearchIndex >= 0 ? activeSearchIndex + 1 : 1;
        return `${currentIndex} / ${matchingIds.length} 筆結果`;
    }

    function scrollMessageIntoView(messageId) {
        requestAnimationFrame(() => {
            chatContainer
                ?.querySelector(`[data-message-id="${messageId}"]`)
                ?.scrollIntoView({
                    behavior: "smooth",
                    block: "center",
                });
        });
    }

    function runSessionSearch(resetIndex = true) {
        const matchingIds = getMatchingMessageIds();

        if (matchingIds.length === 0) {
            activeSearchIndex = -1;
            return;
        }

        if (resetIndex || activeSearchIndex >= matchingIds.length) {
            activeSearchIndex = 0;
        }

        scrollMessageIntoView(matchingIds[activeSearchIndex]);
    }

    function jumpSearchResult(direction) {
        const matchingIds = getMatchingMessageIds();
        if (matchingIds.length === 0) return;

        if (activeSearchIndex < 0) {
            activeSearchIndex = 0;
        } else {
            activeSearchIndex =
                (activeSearchIndex + direction + matchingIds.length) %
                matchingIds.length;
        }

        scrollMessageIntoView(matchingIds[activeSearchIndex]);
    }

    function clearSessionSearch() {
        sessionSearchQuery = "";
        activeSearchIndex = -1;
    }

    function startEditingMessage(message) {
        if (loading) return;

        editingMessageId = message.id;
        editingDraft = message.content;
    }

    function cancelEditingMessage() {
        editingMessageId = null;
        editingDraft = "";
    }

    async function saveEditedMessageAndResend(messageId) {
        const nextText = editingDraft.trim();
        if (!nextText || loading) return;

        const messageIndex = messages.findIndex(
            (message) => message.id === messageId && message.role === "user",
        );
        if (messageIndex === -1) return;

        messages = messages
            .map((message) =>
                message.id === messageId
                    ? {
                          ...message,
                          content: nextText,
                      }
                    : message,
            )
            .slice(0, messageIndex + 1);
        syncActiveSession();
        cancelEditingMessage();
        await requestAssistantReply();
    }

    async function handleChatClick(event) {
        const button = event.target.closest(".code-copy-button");
        if (!button) return;

        const block = button.closest(".code-block");
        const codeElement = block?.querySelector("code");
        const code = codeElement?.textContent || "";

        if (!code.trim()) {
            addSystemMessage("找不到可複製的程式碼內容。");
            return;
        }

        await copyText(code, "程式碼已複製到剪貼簿。");
    }

    function exportConversation() {
        const lines = [
            `# ${deriveSessionTitle(messages)}`,
            "",
            `- Model: ${model}`,
            `- Temperature: ${Number(temperature).toFixed(1)}`,
            `- Top P: ${Number(topP).toFixed(2)}`,
            `- Max Tokens: ${maxTokens}`,
            `- Reasoning Effort: ${reasoningEffort}`,
        ];

        if (systemPrompt.trim()) {
            lines.push("", "## System Prompt", "", systemPrompt.trim());
        }

        for (const message of messages) {
            lines.push(
                "",
                `## ${message.role === "user" ? "User" : message.role === "assistant" ? "Assistant" : "System"}`,
                "",
                message.content,
            );
        }

        const blob = new Blob([lines.join("\n")], {
            type: "text/markdown;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${deriveSessionTitle(messages) || "chat"}.md`;
        link.click();
        URL.revokeObjectURL(url);
    }

    function buildExportSession(session) {
        return {
            title: session.title,
            updatedAt: session.updatedAt,
            messages: session.messages.map((message) => ({
                role: message.role,
                content: message.content,
                createdAt: message.createdAt,
                requestConfig: message.requestConfig || null,
                usage: message.usage || null,
                finishReason: message.finishReason || "",
            })),
        };
    }

    function exportConversationJson() {
        const activeSession = sessions.find(
            (session) => session.id === activeSessionId,
        );
        if (!activeSession) return;

        const payload = {
            app: "ownGPT",
            version: 2,
            exportedAt: new Date().toISOString(),
            session: buildExportSession(activeSession),
        };

        const blob = new Blob([JSON.stringify(payload, null, 2)], {
            type: "application/json;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${deriveSessionTitle(activeSession.messages) || "chat"}.json`;
        link.click();
        URL.revokeObjectURL(url);
    }

    function normalizeImportedMessage(message) {
        if (
            !message ||
            typeof message.content !== "string" ||
            !["user", "assistant", "system"].includes(message.role)
        ) {
            return null;
        }

        return {
            id: nextMessageId++,
            role: message.role,
            content: message.content,
            createdAt: Number(message.createdAt) || Date.now(),
            requestConfig:
                message.requestConfig && typeof message.requestConfig === "object"
                    ? { ...message.requestConfig }
                    : null,
            usage: normalizeUsage(message.usage),
            finishReason:
                typeof message.finishReason === "string"
                    ? message.finishReason
                    : "",
        };
    }

    function normalizeImportedSession(session, index = 0) {
        const importedMessages = Array.isArray(session?.messages)
            ? session.messages
                  .map((message) => normalizeImportedMessage(message))
                  .filter(Boolean)
            : [];

        return {
            id: createSessionId(),
            title:
                typeof session?.title === "string" && session.title.trim()
                    ? session.title.trim()
                    : `匯入對話 ${index + 1}`,
            updatedAt: Number(session?.updatedAt) || Date.now(),
            messages:
                importedMessages.length > 0
                    ? importedMessages
                    : [],
        };
    }

    function parseImportedSessions(payload) {
        if (payload?.app === "ownGPT" && payload?.session) {
            return [normalizeImportedSession(payload.session)];
        }

        if (Array.isArray(payload?.sessions)) {
            return payload.sessions.map((session, index) =>
                normalizeImportedSession(session, index),
            );
        }

        if (Array.isArray(payload)) {
            return payload.map((session, index) =>
                normalizeImportedSession(session, index),
            );
        }

        throw new Error("不支援的匯入格式，請匯入 ownGPT 匯出的 JSON 檔。");
    }

    function openImportDialog() {
        importFileInput?.click();
    }

    async function handleImportConversation(event) {
        const file = event.currentTarget.files?.[0];
        if (!file) return;

        try {
            const text = await file.text();
            const payload = JSON.parse(text);
            const importedSessions = parseImportedSessions(payload);

            sessions = [...importedSessions, ...sessions];
            activeSessionId = importedSessions[0].id;
            messages = cloneMessages(importedSessions[0].messages);
            schedulePersistSessions();
            addSystemMessage(`已匯入 ${importedSessions.length} 個對話。`);
        } catch (error) {
            addSystemMessage(
                error instanceof Error ? error.message : "匯入失敗。",
            );
        } finally {
            event.currentTarget.value = "";
        }
    }

    function renderMarkdown(content) {
        const rawHtml = marked.parse(content || "");
        return DOMPurify.sanitize(rawHtml);
    }

    onMount(() => {
        if (!chatContainer) return undefined;

        const clickHandler = (event) => {
            handleChatClick(event);
        };

        chatContainer.addEventListener("click", clickHandler);

        return () => {
            chatContainer?.removeEventListener("click", clickHandler);
        };
    });

    loadSessions();
    loadSettings();
    normalizeModelSelection();
</script>

<div class="bg-shape bg-shape-a"></div>
<div class="bg-shape bg-shape-b"></div>

<main class="app-shell">
    <section class="settings-panel">
        <div class="panel-badge">OwnGPT Workspace</div>
        <h1>Make Your Own ChatGPT</h1>
        <p class="subtitle">Gemini only，支援 Markdown、System Prompt 與進階生成參數。</p>

        <div class="summary-strip">
            <div class="summary-card">
                <span class="summary-label">Active model</span>
                <strong>{model}</strong>
            </div>
            <div class="summary-card">
                <span class="summary-label">Sessions</span>
                <strong>{sessions.length}</strong>
            </div>
        </div>

        <div class="session-head">
            <span class="field-title">會話</span>
            <button
                class="ghost mini"
                type="button"
                on:click={createNewSession}
                disabled={loading}>+ 新會話</button
            >
        </div>

        <div class="session-list">
            {#each sessions as session}
                <div
                    class={`session-item ${session.id === activeSessionId ? "active" : ""}`}
                >
                    <button
                        class="session-switch"
                        type="button"
                        on:click={() => switchSession(session.id)}
                        disabled={loading}
                        title={session.title}
                    >
                        {session.title}
                    </button>
                    <button
                        class="session-delete"
                        type="button"
                        on:click={() => deleteSession(session.id)}
                        disabled={loading}
                        aria-label="刪除會話"
                    >
                        ×
                    </button>
                </div>
            {/each}
        </div>

        <label for="apiKey">API Key</label>
        <input
            id="apiKey"
            type="password"
            bind:value={apiKey}
            placeholder={GEMINI_API_KEY_HINT}
            autocomplete="off"
        />

        <label for="systemPrompt">System Prompt</label>
        <textarea
            id="systemPrompt"
            rows="5"
            bind:value={systemPrompt}
            placeholder="例如：你是一位資深前端工程師，回答時先給結論，再補步驟。"
        ></textarea>

        <label for="model">Model</label>
        <select id="model" bind:value={model}>
            {#each GEMINI_MODELS as modelOption}
                <option value={modelOption.id}>{modelOption.label}</option>
            {/each}
        </select>

        <div class="parameter-grid">
            <div class="parameter-card span-2">
                <div class="temperature-row">
                    <label for="temperature">Temperature</label>
                    <span class="temperature-value"
                        >{Number(temperature).toFixed(1)}</span
                    >
                </div>
                <input
                    id="temperature"
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    bind:value={temperature}
                />
            </div>

            <div class="parameter-card">
                <div class="temperature-row">
                    <label for="topP">Top P</label>
                    <span class="temperature-value"
                        >{Number(topP).toFixed(2)}</span
                    >
                </div>
                <input
                    id="topP"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    bind:value={topP}
                />
            </div>

            <div class="parameter-card">
                <label for="maxTokens">Max Tokens</label>
                <input
                    id="maxTokens"
                    type="number"
                    min="128"
                    max="8192"
                    step="128"
                    bind:value={maxTokens}
                />
            </div>

            <div class="parameter-card span-2">
                <label for="reasoningEffort">Reasoning Effort</label>
                <select id="reasoningEffort" bind:value={reasoningEffort}>
                    {#each REASONING_OPTIONS as option}
                        <option value={option}>{option}</option>
                    {/each}
                </select>
            </div>
        </div>

        <div class="button-row">
            <button class="secondary" type="button" on:click={saveSettings}
                >儲存設定</button
            >
            <button class="ghost" type="button" on:click={regenerateLastReply}
                disabled={loading}>重新生成</button
            >
        </div>

        <div class="button-row">
            <button class="ghost" type="button" on:click={exportConversation}
                >匯出 Markdown</button
            >
            <button class="ghost" type="button" on:click={exportConversationJson}
                >匯出 JSON</button
            >
        </div>

        <div class="button-row">
            <button class="ghost" type="button" on:click={openImportDialog}
                >匯入對話</button
            >
            <button class="ghost" type="button" on:click={clearConversation}
                >清空對話</button
            >
        </div>

        <input
            class="visually-hidden"
            type="file"
            accept="application/json,.json"
            bind:this={importFileInput}
            on:change={handleImportConversation}
        />
    </section>

    <section class="chat-panel">
        <div class="chat-header">
            <div class="chat-header-main">
                <div class="panel-badge panel-badge-light">Live conversation</div>
                <h2>{deriveSessionTitle(messages)}</h2>
            </div>
            <div class="chat-header-side">
                <div class="chat-search">
                    <input
                        class="search-input"
                        type="search"
                        bind:value={sessionSearchQuery}
                        placeholder="搜尋目前會話關鍵字"
                        on:input={() => runSessionSearch(true)}
                    />
                    <div class="search-actions">
                        <span class="search-meta">{getSearchResultLabel()}</span>
                        <button
                            class="ghost mini"
                            type="button"
                            on:click={() => jumpSearchResult(-1)}
                            disabled={getMatchingMessageIds().length === 0}
                        >
                            上一筆
                        </button>
                        <button
                            class="ghost mini"
                            type="button"
                            on:click={() => jumpSearchResult(1)}
                            disabled={getMatchingMessageIds().length === 0}
                        >
                            下一筆
                        </button>
                        <button
                            class="ghost mini"
                            type="button"
                            on:click={clearSessionSearch}
                            disabled={!sessionSearchQuery.trim()}
                        >
                            清除
                        </button>
                    </div>
                </div>
                <div class="chat-header-meta">
                    <span>{messages.length} messages</span>
                    <span>{loading ? "Streaming" : "Ready"}</span>
                </div>
            </div>
        </div>

        <div class="chat-messages" bind:this={chatContainer}>
            {#if messages.length === 0}
                <div class="empty-state">
                    <div class="empty-state-badge">New conversation</div>
                    <h3>從這裡開始新的對話</h3>
                    <p>先在左側設定 API Key、System Prompt 與模型參數，然後直接輸入問題。</p>
                </div>
            {/if}

            {#each messages as message}
                <div
                    class={`message ${message.role} ${messageMatchesSearch(message) ? "search-hit" : ""} ${getMatchingMessageIds()[activeSearchIndex] === message.id ? "search-hit-active" : ""}`}
                    data-message-id={message.id}
                >
                    <div class="message-toolbar">
                        <span class="message-role">{message.role}</span>
                        <div class="message-actions">
                            {#if message.role === "user"}
                                <button
                                    class="message-copy"
                                    type="button"
                                    on:click={() => startEditingMessage(message)}
                                    disabled={loading}
                                >
                                    編輯
                                </button>
                            {/if}
                            <button
                                class="message-copy"
                                type="button"
                                on:click={() => copyMessage(message.content)}
                            >
                                複製
                            </button>
                        </div>
                    </div>

                    {#if editingMessageId === message.id}
                        <div class="edit-composer">
                            <textarea rows="5" bind:value={editingDraft}></textarea>
                            <div class="edit-actions">
                                <button
                                    class="secondary"
                                    type="button"
                                    on:click={() => saveEditedMessageAndResend(message.id)}
                                    disabled={loading || !editingDraft.trim()}
                                >
                                    儲存並重送
                                </button>
                                <button
                                    class="ghost"
                                    type="button"
                                    on:click={cancelEditingMessage}
                                    disabled={loading}
                                >
                                    取消
                                </button>
                            </div>
                        </div>
                    {:else if message.role === "assistant"}
                        <div class="message-markdown">
                            {@html renderMarkdown(message.content)}
                        </div>
                        {#if message.requestConfig || message.usage}
                            <div class="message-stats">
                                {#if message.requestConfig}
                                    <span class="stat-chip"
                                        >{message.requestConfig.model}</span
                                    >
                                    <span class="stat-chip"
                                        >T {message.requestConfig.temperature}</span
                                    >
                                    <span class="stat-chip"
                                        >Top P {message.requestConfig.topP}</span
                                    >
                                    <span class="stat-chip"
                                        >Max {message.requestConfig.maxTokens}</span
                                    >
                                    <span class="stat-chip"
                                        >Think {message.requestConfig.reasoningEffort}</span
                                    >
                                {/if}
                                {#if message.usage}
                                    <span class="stat-chip usage-chip"
                                        >Prompt {message.usage.promptTokens}</span
                                    >
                                    <span class="stat-chip usage-chip"
                                        >Completion {message.usage.completionTokens}</span
                                    >
                                    <span class="stat-chip usage-chip"
                                        >Total {message.usage.totalTokens}</span
                                    >
                                {/if}
                                {#if message.finishReason}
                                    <span class="stat-chip"
                                        >Finish {message.finishReason}</span
                                    >
                                {/if}
                            </div>
                        {/if}
                    {:else if message.role === "system"}
                        <div class="message-markdown system-markdown">
                            {@html renderMarkdown(message.content)}
                        </div>
                    {:else}
                        <div class="message-plain">{message.content}</div>
                    {/if}
                </div>
            {/each}
        </div>

        <form class="chat-input-row" on:submit={handleSubmit}>
            <input
                type="text"
                bind:value={userInput}
                placeholder="輸入你的問題..."
                required
            />
            <button id="sendBtn" type="submit" disabled={loading}>
                {loading ? "思考中..." : "送出"}
            </button>
            <button
                class="ghost"
                type="button"
                on:click={stopGeneration}
                disabled={!loading}
            >
                停止
            </button>
        </form>
    </section>
</main>
