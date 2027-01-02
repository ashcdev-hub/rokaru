import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { resolveSampling, type RokaruConfig } from "./config"
import { friendlyError } from "./errors"
import { categorize, recordTurn } from "./learning"
import { estimateTokens, truncateToTokens } from "./tokens"
import { streamChat, type ChatMessage, type ContentPart, type ToolCall, type Usage } from "./omlx"
import { getTool, toolSchemas, type ToolContext } from "./tools"
import { bashSandboxEnv } from "./tools/bash"
import { buildSandboxProfile } from "./sandbox"
import { needsPermission, permissionKey } from "./permissions"
import { redactSecrets } from "./redact"
import { sanitizeTerminalText } from "./sanitize"
import { clearWebAllowlist } from "./web"
import { clearSnapshots } from "./undo"
import { discoverSkills, invocableSkills, loadSkill, skillPermission } from "./skills"
import type { Skill } from "./skills"
import * as store from "./store"

let history: ChatMessage[] = []
let warnedContext = false
let lastCacheRatio = 0
let softStop = false
// Set when the user dismisses a question, so the turn doesn't re-ask.
let questionDismissed = false

export function resetHistory(): void {
  for (const message of history) {
    if (typeof message.content === "string") message.content = ""
    else if (Array.isArray(message.content)) message.content = null
  }
  history = []
  warnedContext = false
  lastCacheRatio = 0
  softStop = false
  clearWebAllowlist()
  clearSnapshots()
}

// A detached copy of the model-facing transcript, for persisting a session.
// Callers must not mutate the returned messages (they are fresh clones).
export function snapshotHistory(): ChatMessage[] {
  return structuredClone(history)
}

// Replace the model-facing transcript (used when resuming a saved session).
// The previous messages are zeroised first, matching resetHistory.
export function replaceHistory(next: ChatMessage[]): void {
  for (const message of history) {
    if (typeof message.content === "string") message.content = ""
    else if (Array.isArray(message.content)) message.content = null
  }
  history = structuredClone(next)
  warnedContext = false
  lastCacheRatio = 0
  softStop = false
  clearWebAllowlist()
  clearSnapshots()
}

// "Finish the current tool, then stop": the loop checks this at each round
// boundary and exits cleanly instead of hard-aborting mid-flight.
export function requestSoftStop(): void {
  softStop = true
}
export function clearSoftStop(): void {
  softStop = false
}
export function isSoftStopRequested(): boolean {
  return softStop
}

// AGENTS.md from the workspace, injected into the system prompt (cached).
let projectNotesCache: { workspace: string; text: string } | undefined
export function projectInstructions(workspace: string): string {
  if (projectNotesCache?.workspace === workspace) return projectNotesCache.text
  let text = ""
  try {
    const path = join(workspace, "AGENTS.md")
    if (existsSync(path)) text = readFileSync(path, "utf8").slice(0, 6000).trim()
  } catch {
    // ignore
  }
  projectNotesCache = { workspace, text }
  return text
}

function systemPrompt(config: RokaruConfig, planMode: boolean, workspace: string, skills: Skill[] = []): string {
  const mode = planMode
    ? " You are in PLAN mode: you may only read and search - do not modify files or run commands. Produce a concrete, ordered plan and stop; the user will switch to build mode to execute it."
    : " You are in BUILD mode: you may edit files and run commands, asking permission as required."
  const netOn = store.networkEnabled()
  const netClause = netOn
    ? " Session network is ENABLED by the user (/net on): bash commands can reach the internet (git push/pull, curl, package installs). If a networked command is denied, do not retry around it. Never print tokens, keys, or credential contents."
    : ""
  const web = config.web?.enabled
    ? " You can search the web read-only with web_search, then read a result with web_fetch. You cannot post or send data anywhere." +
      netClause
    : netOn
      ? netClause
      : " You have no network access; do not attempt to reach any host."
  const ask =
    " Whenever you need input from the user — a choice between alternatives, a yes/no, which scope to work on — you MUST call the question tool with 2 to 6 options instead of writing the question in plain text. Never present numbered or lettered options (like (a)/(b) or 1./2./3.) in your reply text; always use the question tool for those. The tool shows the options as a pick list and returns the user's choice."
  const notes = projectInstructions(workspace)
  const project = notes.length > 0 ? `\n\nProject instructions (AGENTS.md):\n${notes}` : ""
  // Skills you can activate — appended last so the mode clause stays at the
  // tail (oMLX prefix cache) and a toggle only changes the very end.
  const skillsText =
    skills.length > 0
      ? " Available skills you can load with the skill tool when useful:\n" +
        skills
          .map((skill) => `  - ${skill.id} · ${skill.name} · ${skill.description}`)
          .join("\n")
      : ""
  // Order matters for oMLX's prefix cache: keep the large, stable content first
  // and the volatile mode clause last, so toggling plan/build only changes the
  // tail of the prompt rather than invalidating the cached prefix.
  const updates = "\nFor substantial work, briefly state your next step, track short task labels with todo_write, and report meaningful findings rather than narrating tool calls. Finish with the outcome and checks. Show generated images, screenshots and renders saved to disk with view_image(previewOnly=true) unless already displayed."
  return config.systemPrompt + updates + web + ask + project + mode + skillsText
}

export interface Attachment {
  name: string
  dataUrl: string
}

export interface TurnOptions {
  baseURL: string
  apiKey: string
  // Cloud providers are remote; local oMLX turns leave this unset.
  allowRemote?: boolean
  model: string
  modelLimit: number
  config: RokaruConfig
  workspace: string
  signal: AbortSignal
  attachments?: Attachment[]
  takeFollowUp?: () => { text: string; images?: Attachment[] } | undefined
  // The invocable skills advertised to the model this turn.
  skills: Skill[]
}

// Sampling parameters resolved for the active model (global defaults merged
// with any per-model override), ready to spread into a chat request.
function samplingParams(options: TurnOptions) {
  const sampling = resolveSampling(options.config, options.model)
  store.setOutputLimit(sampling.maxTokens)
  return {
    temperature: sampling.temperature,
    topP: sampling.topP,
    topK: sampling.topK,
    maxTokens: sampling.maxTokens,
    minP: sampling.minP,
    repetitionPenalty: sampling.repetitionPenalty,
    presencePenalty: sampling.presencePenalty,
  }
}

function applyUsage(usage: Usage): void {
  const promptTokens = usage.prompt_tokens ?? usage.input_tokens ?? 0
  const outputTokens = usage.completion_tokens ?? usage.output_tokens ?? 0
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? 0
  const limit = store.modelLimit()
  store.setMetrics({
    ttft: usage.time_to_first_token ?? usage.time_to_first_visible_token ?? 0,
    tps: usage.generation_tokens_per_second ?? 0,
    outputTokens,
    promptTokens,
    cachedTokens,
    contextLimit: limit,
    elapsed: usage.total_time ?? 0,
    model: store.model(),
  })
  store.setPromptTokens(promptTokens)
  // Warn when a large cached prefix is lost between turns (prompt shape changed).
  const ratio = promptTokens > 0 ? cachedTokens / promptTokens : 0
  if (lastCacheRatio >= 0.5 && ratio < 0.2 && promptTokens > 1500) {
    store.showToast("prompt cache reset — context will reprocess", "warn")
  }
  lastCacheRatio = ratio
  const percent = limit > 0 ? (promptTokens / limit) * 100 : 0
  store.setContextPercent(percent)
  if (percent >= 85 && !warnedContext) {
    warnedContext = true
    store.showToast("context 85% full — /compact to free space", "warn")
  }
}

// Local models sometimes emit near-JSON argument blobs; try a few cheap repairs
// before giving up.
function parseArgs(raw: string): any {
  if (!raw || raw.trim().length === 0) return {}
  const cleaned = raw
    .replace(/^\s*```[a-z]*\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim()
  const candidates = [raw, cleaned, cleaned.replace(/,\s*([}\]])/g, "$1"), cleaned.replace(/'/g, '"')]
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // try the next repair
    }
  }
  return { _raw: raw }
}

// A tool may decide per call whether it is destructive (e.g. the MCP proxy).
function effectiveDestructive(tool: { destructive: boolean; destructiveFor?: (args: any) => boolean }, rawArgs: string): boolean {
  return tool.destructiveFor ? tool.destructiveFor(parseArgs(rawArgs)) : tool.destructive
}

// Raised when a stream produces no visible content or tool call within the
// configured thinking deadline (agent.thinkingTimeoutMs). Distinct from a
// user abort so runTurn can inject an "answer now" retry instead of stopping.
export class ThinkingTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number) {
    super(`model produced no response within ${timeoutMs}ms`)
    this.name = "ThinkingTimeoutError"
    this.timeoutMs = timeoutMs
  }
}

async function streamOnce(
  options: TurnOptions,
  assistantId: string,
): Promise<{ content: string; finishReason: string; firstTokenAt: number; hadTools: boolean }> {
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(options.config, store.mode() === "plan", options.workspace, options.skills) },
    ...history,
  ]
  const startedAt = performance.now()
  let content = ""
  let reasoning = ""
  let flushedContent = 0
  let flushedReasoning = 0
  let firstTokenAt = 0
  let firstReasoningAt = 0
  let firstContentAt = 0
  let finishReason = "stop"
  let lastFlush = performance.now()
  const toolCallCount = { n: 0 }
  // Length of tool-arg text already pushed to the store, per call index, so we
  // only patch the transcript on the flush cadence rather than per token.
  const flushedArgs = new Map<number, number>()

  const flush = (force: boolean) => {
    const now = performance.now()
    if (!force && now - lastFlush < 60) return
    lastFlush = now
    if (content.length > flushedContent) {
      store.appendStream(assistantId, "text", content.slice(flushedContent))
      flushedContent = content.length
    }
    if (reasoning.length > flushedReasoning) {
      store.appendStream(assistantId, "reasoning", reasoning.slice(flushedReasoning))
      flushedReasoning = reasoning.length
    }
    for (const [index, entry] of toolCalls) {
      if (!entry.name) continue
      const pushed = flushedArgs.get(index) ?? 0
      if (entry.args.length !== pushed) {
        store.updateToolPart(assistantId, entry.id, { args: entry.args })
        flushedArgs.set(index, entry.args.length)
      }
    }
  }

  const wantProgress =
    options.allowRemote !== true &&
    options.config.omlx?.prefillProgress === true &&
    store.prefillSupported()
  store.setPrefill(undefined)
  let streamed = false
  const markStreamed = () => {
    if (!streamed) {
      streamed = true
      store.setPrefill(undefined)
    }
  }
  // Thinking deadline: bounds the time from stream start to the first visible
  // content or tool call. Reasoning and prefill-progress events do not extend
  // it, so a model that only deliberates cannot run on indefinitely. Linked
  // to the turn signal so a user interrupt still aborts immediately.
  const thinkingTimeoutMs = options.config.agent?.thinkingTimeoutMs ?? 0
  const streamCtl = new AbortController()
  const onOuterAbort = () => streamCtl.abort()
  if (options.signal.aborted) streamCtl.abort()
  else options.signal.addEventListener("abort", onOuterAbort, { once: true })
  let timedOut = false
  const thinkingTimer =
    thinkingTimeoutMs > 0 && !streamCtl.signal.aborted
      ? setTimeout(() => {
          timedOut = true
          streamCtl.abort()
        }, thinkingTimeoutMs)
      : undefined
  const clearThinkingTimer = () => {
    if (thinkingTimer) clearTimeout(thinkingTimer)
  }
  try {
    for await (const event of streamChat(
      { baseURL: options.baseURL, apiKey: options.apiKey, allowRemote: options.allowRemote },
      {
        model: options.model,
        messages,
        tools: toolSchemas(options.config.web?.enabled === true, store.mode() === "plan", options.skills),
        returnProgress: wantProgress,
        standard: options.allowRemote === true,
        ...samplingParams(options),
      },
      streamCtl.signal,
    )) {
      if (event.type === "progress") {
        store.setPrefill({ total: event.total, cache: event.cache, processed: event.processed, timeMs: event.timeMs })
      } else if (event.type === "reasoning") {
        markStreamed()
        if (!firstTokenAt) firstTokenAt = performance.now()
        if (!firstReasoningAt) firstReasoningAt = performance.now()
        store.setStatus("thinking")
        store.setStatusDetail("")
        reasoning += event.text
        flush(false)
      } else if (event.type === "content") {
        clearThinkingTimer()
        markStreamed()
        if (!firstTokenAt) {
          firstTokenAt = performance.now()
          store.setMetrics({
            ...store.metrics(),
            ttft: (firstTokenAt - startedAt) / 1000,
            model: store.model(),
            contextLimit: store.modelLimit(),
          })
        }
        if (!firstContentAt && firstReasoningAt) {
          firstContentAt = performance.now()
          store.setMessageThinking(assistantId, (firstContentAt - firstReasoningAt) / 1000)
        }
        store.setStatus("streaming")
        store.setStatusDetail("")
        content += event.text
        flush(false)
      } else if (event.type === "toolCall") {
        clearThinkingTimer()
        markStreamed()
        toolCallCount.n += 1
        const entry = toolCalls.get(event.index) ?? { id: event.id ?? `call_${event.index}`, name: "", args: "" }
        if (event.id) entry.id = event.id
        if (event.name) {
          entry.name = event.name
          store.commitStream()
          store.addToolPart(assistantId, entry.id, entry.name, "")
        }
        if (event.argumentsDelta) {
          entry.args += event.argumentsDelta
          // Coalesced: flush() pushes the accumulated args at most every 60ms.
          flush(false)
        }
        toolCalls.set(event.index, entry)
      } else if (event.type === "usage") {
        applyUsage(event.usage)
      } else if (event.type === "finish") {
        finishReason = event.reason
      }
    }
  } catch (err) {
    // Our own thinking deadline, not a user abort: surface it distinctly so
    // runTurn can inject an "answer now" retry.
    if (timedOut && !options.signal.aborted) throw new ThinkingTimeoutError(thinkingTimeoutMs)
    // A server that rejects return_progress: stop asking and retry this stream.
    if (wantProgress && !streamed && /return_progress/i.test((err as Error).message)) {
      store.setPrefillSupported(false)
      store.setPrefill(undefined)
      return streamOnce(options, assistantId)
    }
    throw err
  } finally {
    clearThinkingTimer()
    options.signal.removeEventListener("abort", onOuterAbort)
  }
  flush(true)
  store.commitStream()
  if (firstReasoningAt && !firstContentAt) {
    store.setMessageThinking(assistantId, (performance.now() - firstReasoningAt) / 1000)
  }
  return { content, finishReason, firstTokenAt, hadTools: toolCallCount.n > 0 }
}

const toolCalls = new Map<number, { id: string; name: string; args: string }>()

export function isContextOverflow(error: Error): boolean {
  const m = (error.message || "").toLowerCase()
  return /context.*(length|window|limit)|maximum context|too (long|many tokens)|input length|exceed.{0,20}context|context.{0,20}exceed/.test(
    m,
  )
}

// oMLX 0.8.9 returns a per-request HTTP 400 for an invalid sampling value
// rather than failing every running request. Re-sending the same request
// cannot succeed, so the turn loop surfaces it instead of retrying. Kept
// narrow: other HTTP 400s (e.g. the prefill memory guard) keep existing
// handling.
export function isSamplingValidationError(error: Error): boolean {
  const m = (error.message || "").toLowerCase()
  return (
    /http 400/.test(m) &&
    /temperature|top_p|top_k|min_p|repetition_penalty|presence_penalty|sampling|invalid.{0,30}(value|parameter|param)/.test(
      m,
    )
  )
}

// Post-edit diagnostics run under the same sandbox as the bash tool —
// a workspace's own check script must not get unsandboxed execution just
// because the harness auto-detected it.
async function runCommand(
  command: string,
  cwd: string,
  signal: AbortSignal,
  extraWritePaths: string[],
  network: boolean,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const profile = buildSandboxProfile(cwd, extraWritePaths, { network })
    const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, "/bin/zsh", "-c", command], {
      cwd,
      env: bashSandboxEnv(network),
      signal,
    })
    const cap = 60_000
    let out = ""
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000)
    child.stdout.on("data", (d) => {
      if (out.length < cap) out += d.toString()
    })
    child.stderr.on("data", (d) => {
      if (out.length < cap) out += d.toString()
    })
    child.on("error", () => {
      clearTimeout(timer)
      resolve({ code: -1, output: `error running: ${command}` })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, output: out.slice(0, cap) })
    })
  })
}

// The command run after edits to check the project. Configurable, else detected.
function diagnosticsCommand(config: RokaruConfig, workspace: string): string {
  const configured = config.diagnostics.command.trim()
  if (configured.length > 0) return configured
  try {
    const pkgPath = join(workspace, "package.json")
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> }
      const scripts = pkg.scripts ?? {}
      if (scripts.typecheck) return "bun run typecheck"
      if (scripts["check-types"]) return "bun run check-types"
    }
  } catch {
    // ignore
  }
  if (existsSync(join(workspace, "node_modules", ".bin", "tsc"))) return "./node_modules/.bin/tsc --noEmit"
  return ""
}

// A read-only subagent: its own message history, no editing tools, returns text.
// Subagents can load skills too, so they get the same skills list and tool set.
async function runSubagent(options: TurnOptions, prompt: string): Promise<string> {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        systemPrompt(options.config, true, options.workspace, options.skills) +
        " You are a subagent: gather the requested information with the read-only tools and return a concise answer. Never modify anything.",
    },
    { role: "user", content: prompt },
  ]
  const ctx: ToolContext = {
    workspace: options.workspace,
    extraWritePaths: options.config.sandbox.extraWritePaths,
    signal: options.signal,
    web: options.config.web,
    // Subagents are read-only researchers; they never get networked bash.
    network: false,
  }
  const schemas = toolSchemas(options.config.web?.enabled === true, true, options.skills).filter(
    (s) => s.function.name !== "task" && s.function.name !== "skill",
  )
  for (let round = 0; round < 8; round++) {
    let content = ""
    const calls = new Map<number, { id: string; name: string; args: string }>()
    for await (const ev of streamChat(
      { baseURL: options.baseURL, apiKey: options.apiKey, allowRemote: options.allowRemote },
      {
        model: options.model,
        messages,
        tools: schemas,
        standard: options.allowRemote === true,
        ...samplingParams(options),
      },
      options.signal,
    )) {
      if (ev.type === "content") content += ev.text
      else if (ev.type === "toolCall") {
        const entry = calls.get(ev.index) ?? { id: ev.id ?? `call_${ev.index}`, name: "", args: "" }
        if (ev.id) entry.id = ev.id
        if (ev.name) entry.name = ev.name
        if (ev.argumentsDelta) entry.args += ev.argumentsDelta
        calls.set(ev.index, entry)
      }
    }
    const ordered = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
    if (ordered.length === 0) return content.trim() || "(subagent returned nothing)"
    messages.push({
      role: "assistant",
      content: content || null,
      tool_calls: ordered.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } })),
    })
    for (const call of ordered) {
      const tool = getTool(call.name)
      if (!tool || effectiveDestructive(tool, call.args) || call.name === "question") {
        messages.push({ role: "tool", tool_call_id: call.id, name: call.name, content: "(subagent is read-only)" })
        continue
      }
      try {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.name,
          content: redactSecrets(await tool.run(parseArgs(call.args), ctx)),
        })
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err
        messages.push({ role: "tool", tool_call_id: call.id, name: call.name, content: `error: ${(err as Error).message}` })
      }
    }
  }
  return "(subagent stopped after too many rounds)"
}

function appendRequest(userText: string, attachments: Attachment[] = []) {
  if (attachments.length > 0) {
    const parts: ContentPart[] = []
    if (userText.trim().length > 0) parts.push({ type: "text", text: userText })
    for (const attachment of attachments) {
      parts.push({ type: "image_url", image_url: { url: attachment.dataUrl } })
    }
    history.push({ role: "user", content: parts })
  } else {
    history.push({ role: "user", content: userText })
  }
  store.addUserMessage(userText, attachments.map((a) => a.name), attachments.map((a) => a.dataUrl))
}

export async function runTurn(options: TurnOptions, userText: string): Promise<void> {
  const { config } = options
  const turnStart = performance.now()
  softStop = false
  questionDismissed = false
  store.setTurnStartedAt(turnStart)
  store.setTurnRound(0)
  store.setActiveTools(0)
  appendRequest(userText, options.attachments)
  store.setError(undefined)

  const baseCtx = {
    workspace: options.workspace,
    extraWritePaths: config.sandbox.extraWritePaths,
    signal: options.signal,
    web: config.web,
  }
  const callImages = new Map<string, string[]>()
  let modified = false
  const capResult = (s: string) => {
    const clean = sanitizeTerminalText(s)
    const cap = config.tools.maxResultChars
    let out = clean.length > cap ? `${clean.slice(0, cap)}\n… (truncated ${clean.length - cap} chars)` : clean
    const maxTokens = config.tools.maxResultTokens
    if (maxTokens > 0 && estimateTokens(out) > maxTokens) out = truncateToTokens(out, maxTokens)
    return out
  }

  const executeCall = async (assistantId: string, call: { id: string; name: string; args: string }): Promise<string> => {
    if (call.name === "question") {
      store.setStatus("tool")
      store.setStatusDetail("question")
      store.updateToolPart(assistantId, call.id, { status: "running" })
      const startedAt = performance.now()
      try {
        const parsed = parseArgs(call.args)
        const questionText = String(parsed?.question ?? "").trim()
        const multiSelect = parsed?.multiSelect === true
        // Once the user dismisses a question, don't let the turn loop on more
        // questions (that's what made escaping feel like it did nothing).
        if (questionDismissed) {
          const result =
            "The user skipped an earlier question this turn and does not want more questions. Do NOT call the question tool again — continue with your best judgement or stop, and briefly say what you did."
          store.updateToolPart(assistantId, call.id, { status: "denied", result, durationMs: performance.now() - startedAt })
          return result
        }
        const rawOptions = Array.isArray(parsed?.options) ? parsed.options : []
        const options = rawOptions
          .map((entry: any) =>
            typeof entry === "string"
              ? { label: entry }
              : { label: String(entry?.label ?? ""), description: entry?.description ? String(entry.description) : undefined },
          )
          .filter((entry: { label: string }) => entry.label.length > 0)
          .slice(0, 6)
        if (questionText.length === 0 || options.length < 2) {
          const result = "error: the question tool needs a question and at least two options"
          store.updateToolPart(assistantId, call.id, { status: "error", result, durationMs: performance.now() - startedAt })
          return result
        }
        const answer = await store.requestQuestion(call.id, questionText, options, multiSelect)
        const result =
          answer.kind === "option"
            ? `Q: ${questionText}\nA: ${answer.label}`
            : answer.kind === "multi"
              ? `Q: ${questionText}\nA: [${answer.labels.join(", ")}]`
              : answer.kind === "custom"
                ? `Q: ${questionText}\nA (typed by the user): ${answer.text}`
                : `Q: ${questionText}\nA: the user dismissed the question; do not ask again — continue with your best judgement or stop and say what you did`
        if (answer.kind === "dismissed") questionDismissed = true
        store.updateToolPart(assistantId, call.id, {
          status: answer.kind === "dismissed" ? "denied" : "ok",
          result,
          durationMs: performance.now() - startedAt,
        })
        return capResult(result)
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err
        const result = `error: ${(err as Error).message}`
        store.updateToolPart(assistantId, call.id, { status: "error", result, durationMs: performance.now() - startedAt })
        return result
      }
    }
    if (call.name === "task") {
      store.setStatus("tool")
      store.setStatusDetail("subagent")
      store.updateToolPart(assistantId, call.id, { status: "running" })
      const startedAt = performance.now()
      try {
        const parsed = parseArgs(call.args)
        const prompt = String(parsed?.prompt ?? parsed?.description ?? "").trim() || "Investigate and report concisely."
        const result = capResult(redactSecrets(await runSubagent(options, prompt)))
        store.updateToolPart(assistantId, call.id, { status: "ok", result, durationMs: performance.now() - startedAt })
        return result
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err
        const result = `error: ${(err as Error).message}`
        store.updateToolPart(assistantId, call.id, { status: "error", result, durationMs: performance.now() - startedAt })
        return result
      }
    }
    if (call.name === "skill") {
      const startedAt = performance.now()
      const parsed = parseArgs(call.args)
      const id = String(parsed?.id ?? "").trim()
      if (id.length === 0) {
        const result = "error: the skill tool needs an id to load"
        store.updateToolPart(assistantId, call.id, { status: "error", result, durationMs: performance.now() - startedAt })
        return result
      }
      const skill = options.skills.find((s) => s.id === id)
      if (!skill) {
        const result = `error: unknown skill '${id}'`
        store.updateToolPart(assistantId, call.id, { status: "error", result, durationMs: performance.now() - startedAt })
        return result
      }
      // Permission: allow loads silently, ask prompts, deny rejects.
      const permission = skillPermission(id, config.skills)
      if (permission === "deny") {
        const result = `The user denied permission to load skill '${id}'.`
        store.updateToolPart(assistantId, call.id, { status: "denied", result, durationMs: performance.now() - startedAt })
        return result
      }
      if (permission === "ask") {
        const decision = await store.requestPermission(`skill:${id}`, id, false)
        if (decision === "deny") {
          const result = `The user denied permission to load skill '${id}'.`
          store.updateToolPart(assistantId, call.id, { status: "denied", result, durationMs: performance.now() - startedAt })
          return result
        }
      }
      try {
        const loaded = loadSkill(skill)
        const body = redactSecrets(loaded.body)
        const files = loaded.files.length > 0 ? `\nSupporting files (read as needed):\n${loaded.files.map((f) => `  ${f}`).join("\n")}` : ""
        const message = `You activated the '${skill.name}' skill. Follow these instructions:\n\n${body}${files}`
        history.push({ role: "user", content: message })
        store.addUserMessage(`activated skill: ${skill.name}`, [])
        const result = capResult(`Loaded skill '${skill.name}'.\n${body.slice(0, 400)}${body.length > 400 ? "\n… (see instructions above)" : ""}`)
        store.updateToolPart(assistantId, call.id, { status: "ok", result, durationMs: performance.now() - startedAt })
        return result
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err
        const result = `error: ${(err as Error).message}`
        store.updateToolPart(assistantId, call.id, { status: "error", result, durationMs: performance.now() - startedAt })
        return result
      }
    }
    const tool = getTool(call.name)
    if (!tool) {
      const result = `error: unknown tool '${call.name}'`
      store.updateToolPart(assistantId, call.id, { status: "error", result })
      return result
    }
    const destructive = effectiveDestructive(tool, call.args)
    const parsed = parseArgs(call.args)
    if (
      needsPermission({
        name: call.name,
        destructive,
        args: parsed,
        autoApprove: store.autoApprove(),
        isToolAllowed: store.isToolAllowed,
        isCommandAllowed: store.isCommandAllowed,
      })
    ) {
      const decision = await store.requestPermission(call.name, call.args || "{}", true)
      if (decision === "deny") {
        const result = "The user denied permission to run this tool."
        store.updateToolPart(assistantId, call.id, { status: "denied", result })
        return result
      }
      if (decision === "always") {
        const key = permissionKey(call.name, parsed)
        if (call.name === "bash" && key) store.allowCommand(key)
        else store.allowTool(key)
      }
      if (decision === "all") store.setAutoApprove(true)
    }
    store.setStatus("tool")
    store.setStatusDetail(call.name)
    store.updateToolPart(assistantId, call.id, { status: "running", result: "", live: true })
    const startedAt = performance.now()
    // A per-call abort so a single stuck tool (e.g. a runaway bash) can be
    // cancelled from the transcript without aborting the whole turn.
    const callAbort = new AbortController()
    const onTurnAbort = () => callAbort.abort()
    if (options.signal.aborted) callAbort.abort()
    options.signal.addEventListener("abort", onTurnAbort, { once: true })
    store.registerToolCancel(call.id, () => callAbort.abort())
    try {
    const previews: string[] = []
    const callCtx = {
      ...baseCtx,
      signal: callAbort.signal,
      network: store.networkEnabled(),
        onDiff: (diff: import("./diff").DiffLine[]) =>
          store.updateToolPart(assistantId, call.id, {
            diff: diff.map((line) => ({ ...line, text: redactSecrets(line.text) })),
          }),
        onPreview: (url: string) => {
          if (store.transcriptOptions().inlineImages !== "off" && previews.length < 8 && previews.reduce((n, item) => n + item.length, url.length) <= 32 * 1024 * 1024) previews.push(url)
        },
        onImage: (dataUrl: string) => {
          const list = callImages.get(call.id) ?? []
          list.push(dataUrl)
          callImages.set(call.id, list)
        },
        onOutput: (chunk: string) => store.appendToolOutput(assistantId, call.id, redactSecrets(chunk)),
      }
      const result = capResult(redactSecrets(await tool.run(parseArgs(call.args), callCtx)))
      if (tool.name === "write_file" || tool.name === "edit_file" || tool.name === "replace_in_files") modified = true
      store.updateToolPart(assistantId, call.id, {
        status: (tool.name === "bash" && /^exit (?!0\n)/.test(result)) || (tool.name.startsWith("mcp__") && result.startsWith("error:")) ? "error" : "ok",
        result,
        previews: previews.length ? previews : undefined,
        live: false,
        durationMs: performance.now() - startedAt,
      })
      return result
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        // A real turn abort propagates; a per-tool cancel reports and continues.
        if (options.signal.aborted) throw err
        const result = "cancelled by user"
        store.updateToolPart(assistantId, call.id, {
          status: "error",
          result,
          live: false,
          durationMs: performance.now() - startedAt,
        })
        return result
      }
      const result = `error: ${redactSecrets((err as Error).message)}`
      store.updateToolPart(assistantId, call.id, {
        status: "error",
        result,
        live: false,
        durationMs: performance.now() - startedAt,
      })
      return result
    } finally {
      options.signal.removeEventListener("abort", onTurnAbort)
      store.unregisterToolCancel(call.id)
    }
  }

  // Outcome tracking for the self-tuning scorecard (aggregate counts only).
  let failed = false
  let aborted = false
  let diagnostics: "pass" | "fail" | "none" = "none"

  try {
    let round = 0
    let compacted = false
    let ranDiagnostics = false
    let thinkingRetries = 0
    // Bound total tool rounds so a confused model can't spin forever.
    for (;;) {
      round += 1
      store.setTurnRound(round)
      if (config.tools.maxRounds > 0 && round > config.tools.maxRounds) {
        store.addInfoMessage(`stopped after ${config.tools.maxRounds} tool rounds.`)
        store.setStatus("idle")
        store.setStatusDetail("")
        return
      }
      // "Finish the current tool, then stop" is honoured at each round boundary.
      if (softStop) {
        softStop = false
        store.addInfoMessage("stopped after the current step.")
        store.setStatus("idle")
        store.setStatusDetail("")
        return
      }
      // Only steer after the entire preceding tool batch has matching results.
      if (round > 1 && !options.signal.aborted) {
        const next = options.takeFollowUp?.()
        if (next) appendRequest(next.text, next.images)
      }
      store.setStatus("thinking")
      store.setStatusDetail("prefill")
      const roundStartedAt = performance.now()
      const roundStartedWall = Date.now()
      const assistantId = store.startAssistantMessage()
      toolCalls.clear()

      let attempt = 0
      let result: Awaited<ReturnType<typeof streamOnce>>
      while (true) {
        try {
          result = await streamOnce(options, assistantId)
          break
        } catch (err) {
          const error = err as Error
          if (error instanceof ThinkingTimeoutError) {
            store.commitStream()
            if (thinkingRetries >= 2) {
              store.addInfoMessage(
                `(the model produced no response within ${error.timeoutMs >= 1000 ? `${Math.round(error.timeoutMs / 1000)}s` : `${error.timeoutMs}ms`} of thinking, even after being asked twice to answer now — stopped. Raise agent.thinkingTimeoutMs in your config if this model needs longer.)`,
              )
              store.setStatus("idle")
              store.setStatusDetail("")
              return
            }
            thinkingRetries += 1
            history.push({
              role: "user",
              content:
                "System note: you have spent too long thinking without producing a response. Stop deliberating now and reply with your best answer, or make the tool call you need.",
            })
            store.showToast("thinking timeout — asked the model to answer now", "warn")
            continue
          }
          if (error.name === "AbortError") throw err
          // Invalid sampling parameters: resending the same request can't help.
          if (isSamplingValidationError(error)) throw err
          // Context full: compact once (keeping the current request) and retry.
          if (isContextOverflow(error) && !compacted) {
            compacted = true
            store.setStatusDetail("compacting…")
            if (await compactHistory(options, true)) continue
          }
          const gotAnything = toolCalls.size > 0
          if (gotAnything || attempt >= 2) throw err
          attempt += 1
          store.setStatusDetail(`reconnecting (${attempt})…`)
          await new Promise((resolve) => setTimeout(resolve, 400 * attempt))
        }
      }

      store.setMessageMeta(assistantId, {
        startedAt: roundStartedWall,
        elapsedMs: performance.now() - roundStartedAt,
        tokens: estimateTokens(result.content),
      })

      const ordered = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)

      // A reply cut off at the output limit ends the turn. When it carries
      // tool calls (oMLX 0.8.9 reports these as finish_reason "length"), the
      // whole batch is discarded: its arguments may be partial JSON, so it is
      // never executed and never enters history.
      if (ordered.length === 0 || result.finishReason === "length") {
        const truncatedTools = result.finishReason === "length" && ordered.length > 0
        if (truncatedTools) {
          for (const call of ordered) {
            store.updateToolPart(assistantId, call.id, {
              status: "error",
              result: "truncated at the output limit — not run",
            })
          }
          if (result.content) history.push({ role: "assistant", content: result.content })
        } else {
          history.push({ role: "assistant", content: result.content })
        }
        if (result.finishReason === "length") {
          const limit = resolveSampling(config, options.model).maxTokens
          store.addInfoMessage(
            truncatedTools
              ? `(the tool call hit the ${limit}-token output limit and was cut off, so it was discarded without running — raise sampling.maxTokens, or send "continue" to retry)`
              : `(the reply hit the ${limit}-token output limit and was cut off — raise sampling.maxTokens, or send "continue" to resume)`,
          )
        }
        store.setStatus("idle")
        store.setStatusDetail("")
        return
      }

      const assistantToolCalls: ToolCall[] = ordered.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.args },
      }))
      history.push({ role: "assistant", content: result.content || null, tool_calls: assistantToolCalls })

      // Read-only tools can run together; anything that writes or executes waits.
      // The `skill` tool is read-only in effect but mutates the transcript, so
      // it must run sequentially too.
      const isReadOnly = (call: { name: string; args: string }) => {
        if (call.name === "skill") return false
        const tool = getTool(call.name)
        return tool !== undefined && !effectiveDestructive(tool, call.args)
      }
      const concurrent = ordered.filter(isReadOnly)
      const sequential = ordered.filter((call) => !isReadOnly(call))

      const results = new Map<string, string>()
      store.setActiveTools(ordered.length)
      await Promise.all(
        concurrent.map(async (call) => {
          results.set(call.id, await executeCall(assistantId, call))
        }),
      )
      for (const call of sequential) {
        results.set(call.id, await executeCall(assistantId, call))
      }
      store.setActiveTools(0)

      for (const call of ordered) {
        history.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.name,
          content: sanitizeTerminalText(results.get(call.id) ?? ""),
        })
      }

      // Any images a tool wanted the model to see come back as a user turn.
      const viewed = ordered.flatMap((call) => callImages.get(call.id) ?? [])
      if (viewed.length > 0) {
        const parts: ContentPart[] = [{ type: "text", text: "Here are the images you loaded:" }]
        for (const url of viewed) parts.push({ type: "image_url", image_url: { url } })
        history.push({ role: "user", content: parts })
      }

      if (result.finishReason === "stop") {
        // Post-edit diagnostics: run the project check once and feed failures back.
        if (!ranDiagnostics && modified && config.diagnostics.enabled && store.mode() === "build") {
          const command = diagnosticsCommand(config, options.workspace)
          if (command.length > 0) {
            ranDiagnostics = true
            modified = false
            store.setStatus("tool")
            store.setStatusDetail("checks")
            const { code, output } = await runCommand(
              command,
              options.workspace,
              options.signal,
              config.sandbox.extraWritePaths,
              store.networkEnabled(),
            )
            diagnostics = code !== 0 ? "fail" : "pass"
            if (code !== 0) {
              store.addInfoMessage(`diagnostics · ${command}\n${output.slice(0, 3000)}`)
              history.push({
                role: "user",
                content: `The project check \`${command}\` failed:\n${output.slice(0, 4000)}\nFix the problems, then stop.`,
              })
              continue
            }
            store.showToast(`checks passed · ${command}`, "info")
          }
        }
        store.setStatus("idle")
        store.setStatusDetail("")
        // Ring the terminal bell when a (long) turn finishes.
        if (config.notify && performance.now() - turnStart > 5000) {
          try {
            process.stdout.write("\u0007")
          } catch {
            // ignore
          }
        }
        return
      }
    }
  } catch (err) {
    const error = err as Error
    store.commitStream()
    if (error.name === "AbortError") {
      aborted = true
      store.setStatus("idle")
      store.setStatusDetail("aborted")
      return
    }
    failed = true
    store.setStatus("error")
    store.setStatusDetail("")
    store.setError(friendlyError(error, {
      baseURL: options.baseURL,
      model: options.model,
      provider: options.allowRemote ? "cloud" : "omlx",
    }))
  } finally {
    store.setActiveTools(0)
    if (!aborted) {
      const sampling = resolveSampling(config, options.model)
      recordTurn({
        category: categorize(userText),
        model: options.model,
        sampling: {
          temperature: sampling.temperature,
          repetitionPenalty: sampling.repetitionPenalty,
          topK: sampling.topK,
        },
        ok: !failed,
        diagnostics,
        tokens: store.metrics().outputTokens,
        ms: performance.now() - turnStart,
      })
    }
  }
}

function extractUserTurn(message: ChatMessage): { text: string; attachments: Attachment[] } {
  if (typeof message.content === "string") return { text: message.content, attachments: [] }
  if (Array.isArray(message.content)) {
    const text = message.content
      .filter((part): part is ContentPart & { type: "text" } => part.type === "text")
      .map((part) => part.text)
      .join("\n")
    const attachments = message.content
      .filter((part): part is ContentPart & { type: "image_url" } => part.type === "image_url")
      .map((part, index) => ({ name: `image ${index + 1}`, dataUrl: part.image_url.url }))
    return { text, attachments }
  }
  return { text: "", attachments: [] }
}

// Re-run the most recent turn: drop that user message (and everything the model
// produced after it) and run it again, e.g. after a flubbed local-model reply.
export async function retryLastTurn(options: TurnOptions): Promise<void> {
  let index = -1
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") {
      index = i
      break
    }
  }
  if (index === -1) {
    store.showToast("nothing to retry", "warn")
    return
  }
  const { text, attachments } = extractUserTurn(history[index])
  if (text.trim().length === 0 && attachments.length === 0) {
    store.showToast("nothing to retry", "warn")
    return
  }
  history = history.slice(0, index)
  store.dropFromLastUserMessage()
  await runTurn({ ...options, attachments }, text)
}

// Replace the conversation with a model-written summary to reclaim context.
// When keepLastUser is set the most recent user message is preserved (used when
// recovering from a context-overflow mid-turn).
export async function compactHistory(options: TurnOptions, keepLastUser = false): Promise<boolean> {
  if (history.length === 0) return false
  const lastUser = keepLastUser ? [...history].reverse().find((message) => message.role === "user") : undefined
  const transcript = history
    .map((message) => {
      const body =
        typeof message.content === "string"
          ? message.content
          : Array.isArray(message.content)
            ? message.content
                .filter((part): part is ContentPart & { type: "text" } => part.type === "text")
                .map((part) => part.text)
                .join(" ")
            : ""
      const tools = message.tool_calls ? ` [tools: ${message.tool_calls.map((t) => t.function.name).join(", ")}]` : ""
      return `${message.role}: ${body}${tools}`
    })
    .join("\n")
    .slice(0, 60_000)

  let summary = ""
  try {
    for await (const event of streamChat(
      { baseURL: options.baseURL, apiKey: options.apiKey, allowRemote: options.allowRemote },
      {
        model: options.model,
        messages: [
          { role: "system", content: "You summarise coding sessions tersely." },
          {
            role: "user",
            content:
              "Summarise this session as concise bullets, preserving decisions, file paths and code details needed to continue.\n\n" +
              transcript,
          },
        ],
        temperature: 0.3,
        maxTokens: 1024,
        standard: options.allowRemote === true,
      },
      options.signal,
    )) {
      if (event.type === "content") summary += event.text
    }
  } catch (err) {
    store.showToast(friendlyError(err, {
      baseURL: options.baseURL,
      model: options.model,
      provider: options.allowRemote ? "cloud" : "omlx",
    }), "error")
    return false
  }

  if (summary.trim().length === 0) {
    store.showToast("compact produced nothing", "warn")
    return false
  }

  resetHistory()
  history.push({ role: "system", content: `Summary of earlier conversation:\n${summary}` })
  if (lastUser) history.push({ role: "user", content: lastUser.content })
  store.addInfoMessage(`compacted conversation:\n${summary}`)
  return true
}
