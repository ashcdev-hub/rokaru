import { guardedFetch } from "./guard"

export type Role = "system" | "user" | "assistant" | "tool"

export interface ToolCall {
  id: string
  type: "function"
  function: { name: string; arguments: string }
}

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }

export interface ChatMessage {
  role: Role
  content: string | null | ContentPart[]
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
}

export interface ToolSchema {
  type: "function"
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface Usage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  input_tokens?: number
  output_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
  time_to_first_token?: number
  time_to_first_visible_token?: number
  total_time?: number
  prompt_eval_duration?: number
  generation_duration?: number
  prompt_tokens_per_second?: number
  generation_tokens_per_second?: number
}

export interface ChatParams {
  model: string
  messages: ChatMessage[]
  tools?: ToolSchema[]
  temperature?: number
  topP?: number
  topK?: number
  maxTokens?: number
  minP?: number
  repetitionPenalty?: number
  presencePenalty?: number
  // Ask oMLX to stream prompt (prefill) progress chunks.
  returnProgress?: boolean
  // Omit oMLX-specific sampling fields for strict OpenAI-compatible endpoints.
  standard?: boolean
}

export type StreamEvent =
  | { type: "reasoning"; text: string }
  | { type: "content"; text: string }
  | { type: "toolCall"; index: number; id?: string; name?: string; argumentsDelta?: string }
  | { type: "usage"; usage: Usage }
  | { type: "progress"; total: number; cache: number; processed: number; timeMs: number }
  | { type: "finish"; reason: string }

export interface ClientOptions {
  baseURL: string
  apiKey: string
  // Cloud providers are remote; local oMLX calls leave this unset.
  allowRemote?: boolean
}

export interface ModelInfo {
  id: string
  maxModelLen: number
  // oMLX 0.8.x reports the model kind (llm, vlm, embedding, reranker, ...).
  // Older servers omit it, so it stays optional.
  modelType?: string
}

// A model's residency/settings from GET /v1/models/status.
export interface ModelStatus {
  id: string
  loaded: boolean
  is_loading: boolean
  pinned: boolean
  actualSize: number
  modelType: string
  alias?: string
  // oMLX 0.8.9 extra API names for the same physical model. Absent on the
  // base entry of older servers and on exposed-profile entries.
  additionalAliases?: string[]
  thinkingDefault: boolean | null
  // Effective context window oMLX will actually serve (preferred over the
  // /v1/models max_model_len when present).
  maxContextWindow?: number
  // Per-model effective generation cap, when configured server-side.
  maxTokens?: number
  // Reasoning stops this model accepts ("off", "low", ...). Unused by P0 but
  // parsed so later features can read it without another shape change.
  reasoningLevels?: string[]
  // Exposed profiles share a physical model; this points at it.
  sourceModelId?: string
}

// Version and lightweight state from GET /api/status (server root).
export interface ServerStatus {
  version?: string
  loadedModels: string[]
}

export interface HealthInfo {
  ok: boolean
  loading: boolean
  status: number
  detail?: string
}

export interface Capabilities {
  health: HealthInfo
  models: ModelStatus[]
  // The id of an available embedding engine, if any (enables semantic search).
  embeddingModel?: string
}

// The server root (health lives there, not under /v1).
export function serverOrigin(baseURL: string): string {
  const trimmed = baseURL.replace(/\/+$/, "")
  return trimmed.endsWith("/v1") ? trimmed.slice(0, -3) : trimmed
}

function headers(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  }
}

export async function listModels(opts: ClientOptions): Promise<ModelInfo[]> {
  const res = await guardedFetch(
    `${opts.baseURL}/models`,
    { headers: { Authorization: `Bearer ${opts.apiKey}`, Accept: "application/json" } },
    { allowRemote: opts.allowRemote },
  )
  if (!res.ok) throw new Error(`oMLX /models returned HTTP ${res.status}`)
  const body = (await res.json()) as {
    data?: Array<{ id: string; max_model_len?: number; model_type?: string }>
  }
  return (body.data ?? []).map((m) => ({
    id: m.id,
    maxModelLen: typeof m.max_model_len === "number" ? m.max_model_len : 0,
    modelType: typeof m.model_type === "string" ? m.model_type : undefined,
  }))
}

// oMLX 0.8.x can serve chat from LLMs and VLMs; everything else (embedding,
// reranker, decision, audio, markitdown) has its own endpoint and would fail
// here. An empty/unknown type is treated as chat-capable so older servers,
// which don't report model_type, keep working unchanged.
const CHAT_MODEL_TYPES = new Set(["llm", "vlm"])

export function isChatCapableType(type: string | undefined): boolean {
  if (!type) return true
  return CHAT_MODEL_TYPES.has(type.toLowerCase())
}

// Filter /v1/models down to chat-capable entries. If no entry carries a type
// (pre-0.8 oMLX), return the list untouched rather than hiding everything.
export function chatCapableModels(models: ModelInfo[]): ModelInfo[] {
  if (!models.some((m) => typeof m.modelType === "string" && m.modelType.length > 0)) {
    return models
  }
  return models.filter((m) => isChatCapableType(m.modelType))
}

// Resolve a display id (alias/profile) from /v1/models to the physical model id
// that /load and /unload key on. `virtual` marks entries that cannot be warmed:
// non-chat models and unknown ids such as Claude tier aliases.
export interface ResidencyTarget {
  id: string
  loaded: boolean
  virtual: boolean
}

// Find the status entry serving `modelId`: exact id first, then the primary
// alias, then oMLX 0.8.9 additional aliases — so an alias never steals
// another model's exact id.
export function findModelStatus(status: ModelStatus[], modelId: string): ModelStatus | undefined {
  return (
    status.find((s) => s.id === modelId) ??
    status.find((s) => s.alias === modelId) ??
    status.find((s) => s.additionalAliases?.includes(modelId))
  )
}

export function resolveResidencyTarget(status: ModelStatus[], modelId: string): ResidencyTarget {
  // No status data (older server or transient failure): fall back to the id
  // as-is so best-effort warm-up still happens.
  if (status.length === 0) return { id: modelId, loaded: false, virtual: false }
  const entry = findModelStatus(status, modelId)
  if (!entry) return { id: modelId, loaded: false, virtual: true }
  return {
    id: entry.sourceModelId ?? entry.id,
    loaded: entry.loaded,
    virtual: !isChatCapableType(entry.modelType),
  }
}

// Physical ids of loaded chat models to evict before loading `keepModelId`.
// Deduped because an exposed profile and its source share residency.
export function residentEvictionIds(status: ModelStatus[], keepModelId: string): string[] {
  const keep = resolveResidencyTarget(status, keepModelId).id
  const seen = new Set<string>()
  const ids: string[] = []
  for (const s of status) {
    if (!s.loaded || !isChatCapableType(s.modelType)) continue
    const physical = s.sourceModelId ?? s.id
    if (physical === keep || seen.has(physical)) continue
    seen.add(physical)
    ids.push(physical)
  }
  return ids
}

// GET /health — 200 healthy, 503 while (pinned) models preload. Never throws.
export async function health(opts: ClientOptions, timeoutMs = 4000): Promise<HealthInfo> {
  try {
    const res = await guardedFetch(
      `${serverOrigin(opts.baseURL)}/health`,
      {
        headers: { Authorization: `Bearer ${opts.apiKey}` },
        signal: AbortSignal.timeout(timeoutMs),
      },
      { allowRemote: opts.allowRemote },
    )
    if (res.status === 503) {
      let detail = "loading"
      try {
        const body = (await res.json()) as { status?: string }
        if (typeof body?.status === "string") detail = body.status
      } catch {
        // keep default
      }
      return { ok: true, loading: true, status: 503, detail }
    }
    return { ok: res.ok, loading: false, status: res.status }
  } catch (err) {
    return { ok: false, loading: false, status: 0, detail: (err as Error).message }
  }
}

// GET /api/status (server root) — version and loaded models. Best-effort:
// older builds or an auth failure just yield an empty result.
export async function serverStatus(opts: ClientOptions, timeoutMs = 3000): Promise<ServerStatus> {
  try {
    const res = await guardedFetch(
      `${serverOrigin(opts.baseURL)}/api/status`,
      {
        headers: { Authorization: `Bearer ${opts.apiKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      },
      { allowRemote: opts.allowRemote },
    )
    if (!res.ok) return { loadedModels: [] }
    const body = (await res.json()) as { version?: unknown; loaded_models?: unknown }
    return {
      version: typeof body?.version === "string" ? body.version : undefined,
      loadedModels: Array.isArray(body?.loaded_models)
        ? body.loaded_models.map((m) => String(m))
        : [],
    }
  } catch {
    return { loadedModels: [] }
  }
}

// GET /v1/models/status — residency and per-model metadata. Tolerant of shape.
export async function listModelStatus(opts: ClientOptions, timeoutMs = 5000): Promise<ModelStatus[]> {
  try {
    const res = await guardedFetch(
      `${opts.baseURL}/models/status`,
      {
        headers: { Authorization: `Bearer ${opts.apiKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      },
      { allowRemote: opts.allowRemote },
    )
    if (!res.ok) return []
    const body = (await res.json()) as unknown
    const list = Array.isArray(body)
      ? body
      : ((body as { models?: unknown[]; data?: unknown[] }).models ??
        (body as { data?: unknown[] }).data ??
        [])
    return (list as any[]).map((m) => ({
      id: String(m?.id ?? m?.model_id ?? ""),
      loaded: m?.loaded === true,
      is_loading: m?.is_loading === true,
      pinned: m?.pinned === true,
      actualSize: typeof m?.actual_size === "number" ? m.actual_size : 0,
      modelType: String(m?.model_type ?? ""),
      alias: typeof m?.model_alias === "string" ? m.model_alias : undefined,
      additionalAliases: Array.isArray(m?.additional_aliases)
        ? m.additional_aliases.filter(
            (a: unknown): a is string => typeof a === "string" && a.length > 0,
          )
        : undefined,
      thinkingDefault: typeof m?.thinking_default === "boolean" ? m.thinking_default : null,
      maxContextWindow:
        typeof m?.max_context_window === "number" ? m.max_context_window : undefined,
      maxTokens: typeof m?.max_tokens === "number" ? m.max_tokens : undefined,
      reasoningLevels: Array.isArray(m?.reasoning_levels)
        ? m.reasoning_levels.filter((r: unknown): r is string => typeof r === "string")
        : undefined,
      sourceModelId: typeof m?.source_model_id === "string" ? m.source_model_id : undefined,
    }))
  } catch {
    return []
  }
}

export interface LoadResult {
  ok: boolean
  status: number
  message?: string
}

// Pull a human-readable reason out of an error response. oMLX uses
// {error:{message}}; anything else falls back to trimmed raw text.
async function readErrorMessage(res: Response): Promise<string | undefined> {
  try {
    const text = await res.text()
    if (!text) return undefined
    try {
      const parsed = JSON.parse(text)
      const msg = parsed?.error?.message ?? parsed?.message ?? parsed?.detail
      if (typeof msg === "string" && msg.length > 0) return msg
    } catch {
      // Not JSON — use the raw text below.
    }
    return text.replace(/\s+/g, " ").trim().slice(0, 400) || undefined
  } catch {
    return undefined
  }
}

// POST /v1/models/{id}/load — warm a model into memory. Long-running
// for big models, so callers fire it off and poll status rather than awaiting it.
// A 507 means the server can't fit the model alongside what's resident;
// the message usually says to unload another model.
export async function loadModel(opts: ClientOptions, id: string): Promise<LoadResult> {
  try {
    const res = await guardedFetch(
      `${opts.baseURL}/models/${encodeURIComponent(id)}/load`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}` },
        signal: AbortSignal.timeout(30 * 60_000),
      },
      { allowRemote: opts.allowRemote },
    )
    if (res.ok) return { ok: true, status: res.status }
    return { ok: false, status: res.status, message: await readErrorMessage(res) }
  } catch {
    return { ok: false, status: 0 }
  }
}

export interface UnloadResult {
  ok: boolean
  status: number
  // 0.8.x returns 202 when the model is queued for unload behind active
  // streams; memory frees asynchronously, so callers should poll status.
  queued: boolean
}

// POST /v1/models/{id}/unload — evict a model from memory to make room.
// This never unpins: a pinned model stays pinned and autoloads again on the
// next server restart.
export async function unloadModel(opts: ClientOptions, id: string): Promise<UnloadResult> {
  try {
    const res = await guardedFetch(
      `${opts.baseURL}/models/${encodeURIComponent(id)}/unload`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}` },
        signal: AbortSignal.timeout(60_000),
      },
      { allowRemote: opts.allowRemote },
    )
    return { ok: res.ok, status: res.status, queued: res.status === 202 }
  } catch {
    return { ok: false, status: 0, queued: false }
  }
}

// Probe the server for health, model residency and embedding availability.
export async function probeCapabilities(opts: ClientOptions): Promise<Capabilities> {
  const [h, models] = await Promise.all([health(opts), listModelStatus(opts)])
  const embedding = models.find((m) => m.modelType === "embedding")
  return { health: h, models, embeddingModel: embedding?.id }
}

export async function* streamChat(
  opts: ClientOptions,
  params: ChatParams,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const body: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    stream: true,
    stream_options: { include_usage: true },
  }
  if (params.returnProgress && !params.standard) body.return_progress = true
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools
    body.tool_choice = "auto"
  }
  if (typeof params.temperature === "number") body.temperature = params.temperature
  if (typeof params.topP === "number") body.top_p = params.topP
  if (typeof params.topK === "number" && !params.standard) body.top_k = params.topK
  if (typeof params.maxTokens === "number") body.max_tokens = params.maxTokens
  if (typeof params.minP === "number" && !params.standard) body.min_p = params.minP
  if (typeof params.repetitionPenalty === "number" && !params.standard) {
    body.repetition_penalty = params.repetitionPenalty
  }
  if (typeof params.presencePenalty === "number") body.presence_penalty = params.presencePenalty

  const res = await guardedFetch(
    `${opts.baseURL}/chat/completions`,
    {
      method: "POST",
      headers: headers(opts.apiKey),
      body: JSON.stringify(body),
      signal,
    },
    { allowRemote: opts.allowRemote },
  )

  if (!res.ok || !res.body) {
    let detail = ""
    try {
      detail = await res.text()
    } catch {
      // ignore
    }
    // Prefer the server's own message over a wall of JSON.
    let message = detail
    try {
      const parsed = JSON.parse(detail)
      message = parsed?.error?.message ?? parsed?.message ?? detail
    } catch {
      // not JSON
    }
    message = String(message).replace(/\s+/g, " ").trim().slice(0, 400)
    throw new Error(`oMLX HTTP ${res.status}${message ? `: ${message}` : ""}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let newline: number
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "")
        buffer = buffer.slice(newline + 1)
        if (!line.startsWith("data:")) continue
        const payload = line.slice(5).trimStart()
        if (payload === "[DONE]") return
        if (payload.length === 0) continue

        let chunk: any
        try {
          chunk = JSON.parse(payload)
        } catch {
          continue
        }

        const progress = chunk?.prompt_progress
        if (progress && typeof progress.processed === "number") {
          yield {
            type: "progress",
            total: Number(progress.total ?? 0),
            cache: Number(progress.cache ?? 0),
            processed: Number(progress.processed ?? 0),
            timeMs: Number(progress.time_ms ?? 0),
          }
        }

        const choice = chunk?.choices?.[0]
        if (choice) {          const delta = choice.delta ?? {}
          if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
            yield { type: "reasoning", text: delta.reasoning_content }
          }
          if (typeof delta.content === "string" && delta.content.length > 0) {
            yield { type: "content", text: delta.content }
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              yield {
                type: "toolCall",
                index: typeof tc.index === "number" ? tc.index : 0,
                id: tc.id,
                name: tc.function?.name,
                argumentsDelta: tc.function?.arguments,
              }
            }
          }
          if (typeof choice.finish_reason === "string") {
            yield { type: "finish", reason: choice.finish_reason }
          }
        }

        if (chunk?.usage) {
          yield { type: "usage", usage: chunk.usage as Usage }
        }
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // ignore
    }
  }
}
