import {
  chatCapableModels,
  findModelStatus,
  health,
  listModelStatus,
  listModels,
  loadModel,
  residentEvictionIds,
  resolveResidencyTarget,
  serverOrigin,
  serverStatus,
  streamChat,
  unloadModel,
  type StreamEvent,
} from "../src/omlx"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

const realFetch = globalThis.fetch
const opts = { baseURL: "http://127.0.0.1:8000/v1", apiKey: "k" }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function sseResponse(lines: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder()
      for (const line of lines) controller.enqueue(enc.encode(line))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

// serverOrigin
check("origin strips /v1", serverOrigin("http://127.0.0.1:8000/v1") === "http://127.0.0.1:8000")
check("origin strips trailing slash", serverOrigin("http://127.0.0.1:8000/v1/") === "http://127.0.0.1:8000")
check("origin keeps a bare host", serverOrigin("http://127.0.0.1:8000") === "http://127.0.0.1:8000")

// health
{
  globalThis.fetch = (async () => jsonResponse({ status: "loading" }, 503)) as typeof fetch
  const h = await health(opts)
  check("health 503 is loading", h.loading === true && h.status === 503 && h.detail === "loading")
}
{
  globalThis.fetch = (async () => jsonResponse({ status: "ok" }, 200)) as typeof fetch
  const h = await health(opts)
  check("health 200 is healthy", h.ok === true && h.loading === false)
}
{
  globalThis.fetch = (async () => {
    throw new Error("boom")
  }) as typeof fetch
  const h = await health(opts)
  check("health handles errors", h.ok === false && h.status === 0)
}

// listModels
{
  globalThis.fetch = (async () =>
    jsonResponse({
      data: [
        { id: "chat", max_model_len: 32768, model_type: "llm" },
        { id: "embed", max_model_len: 8192, model_type: "embedding" },
        { id: "plain" },
      ],
    })) as typeof fetch
  const m = await listModels(opts)
  check("models maps model_type", m[0]?.modelType === "llm" && m[1]?.modelType === "embedding")
  check("models keeps max_model_len", m[0]?.maxModelLen === 32768)
  check("models leaves untyped models undefined", m[2]?.modelType === undefined)
}

// chatCapableModels
{
  const typed = [
    { id: "chat", maxModelLen: 1, modelType: "llm" },
    { id: "vision", maxModelLen: 1, modelType: "vlm" },
    { id: "embed", maxModelLen: 1, modelType: "embedding" },
    { id: "rerank", maxModelLen: 1, modelType: "reranker" },
  ]
  const kept = chatCapableModels(typed).map((m) => m.id)
  check("chat models keep llm + vlm", kept.join(",") === "chat,vision")
  const untyped = [{ id: "a", maxModelLen: 1 }, { id: "b", maxModelLen: 1 }]
  check("untyped servers pass through", chatCapableModels(untyped).length === 2)
}

// listModelStatus
{
  globalThis.fetch = (async () =>
    jsonResponse({
      models: [
        {
          id: "a",
          loaded: true,
          is_loading: false,
          pinned: true,
          actual_size: 123,
          model_type: "llm",
          thinking_default: true,
          max_context_window: 65536,
          max_tokens: 8192,
          reasoning_levels: ["off", "low", "high"],
        },
      ],
    })) as typeof fetch
  const s = await listModelStatus(opts)
  check("status maps fields", s[0]?.id === "a" && s[0].loaded && s[0].pinned && s[0].thinkingDefault === true)
  check(
    "status maps 0.8 fields",
    s[0]?.maxContextWindow === 65536 &&
      s[0]?.maxTokens === 8192 &&
      s[0]?.reasoningLevels?.join(",") === "off,low,high",
  )
}

// listModelStatus: oMLX 0.8.9 additional_aliases
{
  globalThis.fetch = (async () =>
    jsonResponse({
      models: [
        { id: "a", loaded: true, model_type: "llm", additional_aliases: ["coding", 42, "", "fast"] },
        { id: "b", loaded: false, model_type: "llm" },
      ],
    })) as typeof fetch
  const s = await listModelStatus(opts)
  check("status maps additional_aliases, dropping junk", s[0]?.additionalAliases?.join(",") === "coding,fast")
  check("status leaves additionalAliases undefined when absent", s[1]?.additionalAliases === undefined)
}

// findModelStatus / residency: additional aliases resolve, exact ids win
{
  const status = [
    { id: "base", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", additionalAliases: ["coding", "other"], thinkingDefault: null },
    { id: "other", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", alias: "coding", thinkingDefault: null },
  ]
  // Passes run exact id, then primary alias, then additional aliases, so
  // "coding" resolves via other's primary alias and "other" via its exact id,
  // even though base lists both as additional aliases.
  check("primary alias beats additional alias", findModelStatus(status, "coding")?.id === "other")
  check("exact id beats additional alias", findModelStatus(status, "other")?.id === "other")
  const added = [
    { id: "base", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", additionalAliases: ["coding"], thinkingDefault: null },
    { id: "other", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", thinkingDefault: null },
  ]
  const byAdded = resolveResidencyTarget(added, "coding")
  check("additional alias resolves to physical id", byAdded.id === "base" && byAdded.loaded && !byAdded.virtual)
  check("eviction skips the additional-alias target", residentEvictionIds(added, "coding").join(",") === "other")
}

// resolve a profile/alias to its physical id and its residency
{
  const status = [
    { id: "base", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", alias: "friendly", thinkingDefault: null },
    { id: "base:fast", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", sourceModelId: "base", thinkingDefault: null },
  ]
  const byAlias = resolveResidencyTarget(status, "friendly")
  check("alias resolves to physical id", byAlias.id === "base" && byAlias.loaded && !byAlias.virtual)
  const byProfile = resolveResidencyTarget(status, "base:fast")
  check("profile resolves to source id", byProfile.id === "base" && byProfile.loaded)
  const missing = resolveResidencyTarget(status, "claude-opus")
  check("unknown ids are virtual", missing.virtual === true)
  const evict = residentEvictionIds(status, "friendly")
  check("eviction skips the target and dedupes profiles", evict.length === 0)
  const other = [...status, { id: "other", loaded: true, is_loading: false, pinned: false, actualSize: 0, modelType: "llm", thinkingDefault: null }]
  check("eviction lists other physical models", residentEvictionIds(other, "friendly").join(",") === "other")
}

// serverStatus
{
  globalThis.fetch = (async () => jsonResponse({ version: "0.8.4", loaded_models: ["m"] })) as typeof fetch
  const s = await serverStatus(opts)
  check("serverStatus reads version", s.version === "0.8.4" && s.loadedModels.join(",") === "m")
}
{
  globalThis.fetch = (async () => new Response("nope", { status: 500 })) as typeof fetch
  const s = await serverStatus(opts)
  check("serverStatus tolerates errors", s.version === undefined && s.loadedModels.length === 0)
}
{
  globalThis.fetch = (async () => jsonResponse({ data: [{ id: "b", model_type: "embedding" }] })) as typeof fetch
  const s = await listModelStatus(opts)
  check("status accepts {data} shape", s.length === 1 && s[0].modelType === "embedding")
}
{
  globalThis.fetch = (async () => jsonResponse([{ id: "c" }])) as typeof fetch
  const s = await listModelStatus(opts)
  check("status accepts a bare array", s.length === 1 && s[0].id === "c")
}
{
  globalThis.fetch = (async () => new Response("nope", { status: 500 })) as typeof fetch
  check("status returns [] on error", (await listModelStatus(opts)).length === 0)
}

// loadModel
{
  globalThis.fetch = (async () => jsonResponse({ status: "ok" })) as typeof fetch
  const r = await loadModel(opts, "m")
  check("loadModel ok on 200", r.ok === true && r.status === 200 && r.message === undefined)
}
{
  globalThis.fetch = (async () => new Response("bad", { status: 500 })) as typeof fetch
  const r = await loadModel(opts, "m")
  check("loadModel surfaces plain-text errors", r.ok === false && r.status === 500 && r.message === "bad")
}
{
  globalThis.fetch = (async () =>
    jsonResponse({ error: { message: "Cannot load m: projected memory exceeds the ceiling. Unload another model." } }, 507)) as typeof fetch
  const r = await loadModel(opts, "m")
  check("loadModel surfaces the 507 reason", r.ok === false && r.status === 507 && (r.message ?? "").includes("Unload another model"))
}
{
  globalThis.fetch = (async () => {
    throw new Error("boom")
  }) as typeof fetch
  const r = await loadModel(opts, "m")
  check("loadModel handles fetch errors", r.ok === false && r.status === 0)
}

// unloadModel
{
  let seen: { url: string; method?: string } | undefined
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url: String(url), method: init?.method }
    return jsonResponse({ status: "ok" })
  }) as typeof fetch
  const r = await unloadModel(opts, "m")
  check("unloadModel ok on 200", r.ok === true && r.status === 200 && r.queued === false)
  check("unloadModel posts to /models/{id}/unload", seen?.method === "POST" && (seen?.url ?? "").endsWith("/models/m/unload"))
}
{
  globalThis.fetch = (async () => jsonResponse({ status: "unloading" }, 202)) as typeof fetch
  const r = await unloadModel(opts, "m")
  check("unloadModel reports queued 202", r.ok === true && r.status === 202 && r.queued === true)
}
{
  globalThis.fetch = (async () => new Response("bad", { status: 500 })) as typeof fetch
  const r = await unloadModel(opts, "m")
  check("unloadModel false on error", r.ok === false && r.queued === false)
}

// streamChat: progress + content + usage, and the request body flag
{
  let sentBody: any
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sentBody = JSON.parse(String(init?.body))
    return sseResponse([
      'data: {"choices":[],"prompt_progress":{"total":100,"cache":20,"processed":40,"time_ms":500}}\n',
      'data: {"choices":[{"delta":{"content":"hi"}}]}\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n',
      "data: [DONE]\n",
    ])
  }) as typeof fetch

  const events: StreamEvent[] = []
  for await (const ev of streamChat(opts, { model: "m", messages: [], returnProgress: true }, new AbortController().signal)) {
    events.push(ev)
  }
  const progress = events.find((e) => e.type === "progress") as Extract<StreamEvent, { type: "progress" }> | undefined
  check("return_progress is sent", sentBody?.return_progress === true)
  check("progress event parsed", !!progress && progress.total === 100 && progress.processed === 40 && progress.cache === 20 && progress.timeMs === 500)
  check("content still parsed", events.some((e) => e.type === "content" && e.text === "hi"))
  check("usage still parsed", events.some((e) => e.type === "usage"))
  check("finish still parsed", events.some((e) => e.type === "finish" && e.reason === "stop"))
}

globalThis.fetch = realFetch

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
