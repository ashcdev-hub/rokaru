import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import type { Theme } from "./theme"

export interface SamplingConfig {
  temperature: number
  topP: number
  topK: number
  maxTokens: number
  minP: number
  // 1.0 = disabled. Raise (e.g. 1.05-1.15) to break repetition loops.
  repetitionPenalty: number
  presencePenalty: number
}

export interface SandboxConfig {
  // Extra absolute paths the sandboxed bash tool may write to, beyond the
  // workspace root and the system temp dir.
  extraWritePaths: string[]
  // Default session network state for the bash tool (/net). Off by default:
  // sandboxed commands then have no network at all. When true, launches start
  // with network on; bash permission prompts then work as usual.
  network?: boolean
}

export interface WebConfig {
  // Off by default. When on, the model gets read-only web tools and the
  // harness may make outbound HTTPS requests (still never POSTs data).
  enabled: boolean
  searchURL: string
  maxResults: number
  maxBytes: number
  timeoutMs: number
  // Only allow fetching URLs that came back from a web_search this session.
  fetchOnlySearchResults: boolean
  // Cap on bytes a single web_download may save (default 256 MB).
  downloadMaxBytes: number
  // Timeout for a single web_download, in ms (default 5 minutes).
  downloadTimeoutMs: number
}

export interface McpServerConfig {
  command: string
  args?: string[]
  env?: Record<string, string>
}

export interface McpConfig {
  // Local stdio MCP servers. Each is spawned as a child process.
  servers: Record<string, McpServerConfig>
  // Shorten MCP tool descriptions before injecting them. Every tool and every
  // argument is kept; only the prose is trimmed. Off by default.
  trimDescriptions?: boolean
}

export interface SkillsConfig {
  // Extra local skill directories to scan, resolved the same way opencode does
  // (relative from cwd, ~/ for home, absolute as written). Combined with the
  // built-in global + project sources rather than replacing them.
  sources?: string[]
  // Skill permission rules, evaluated in order with last-match-wins: deny, then
  // allow. "*" matches every skill. "id*" and "*id" prefix/suffix wildcards are
  // supported. Unmatched skills default to "ask" (advertised, prompted on load).
  allow?: string[]
  deny?: string[]
}

export interface ToolsConfig {
  // Cap on characters of a single tool result sent to the model.
  maxResultChars: number
  // Cap on estimated tokens of a single tool result (0 = no token cap).
  maxResultTokens: number
  // Max tool-call rounds per turn before the agent is stopped.
  maxRounds: number
}

export interface DiagnosticsConfig {
  enabled: boolean
  // Command to run after edits; empty means auto-detect.
  command: string
}

export interface LearningConfig {
  // Track which model/settings work best per task category and suggest them.
  enabled: boolean
  // Persist the (content-free) scorecard to disk so it survives restarts.
  persist: boolean
  // Minimum runs before a model/setting is considered for a suggestion.
  minRuns: number
}

export interface UiConfig {
  compactOperations?: boolean
  groupOperations?: boolean
  inlineProgress?: boolean
  inlineImages?: "auto" | "off"
  showOperationDuration?: boolean
  autoExpandErrors?: boolean
  // Disable animations (rain, fades, spinners, pulses). Useful on SSH/tmux,
  // low-power terminals, or for a reduced-motion preference. Also enabled by
  // the NO_COLOR env var.
  reduceMotion: boolean
  // Start in the high-contrast palette. Also enabled by NO_COLOR.
  highContrast: boolean
  // Theme applied on startup: a built-in name or a saved custom theme name.
  theme: string
  // A user-built custom theme, saved so it survives a restart.
  customTheme?: { name: string; palette: Theme }
}

export interface SessionsConfig {
  // Save transcripts to disk so they survive a restart and can be resumed from
  // /sessions. On by default; set false for a RAM-only session.
  persist: boolean
  // Override the data directory (defaults to $ROKARU_DATA_DIR, then
  // $XDG_DATA_HOME/rokaru, then ~/.local/share/rokaru).
  dir?: string
  // Retain at most this many sessions per project (0 = no limit).
  maxPerProject: number
  // Delete sessions older than this many days (0 = keep forever).
  maxAgeDays: number
}

export interface CloudModelConfig {
  // Display name in the startup picker. Defaults to the model id.
  name?: string
  // OpenAI-compatible API root, e.g. https://api.openai.com/v1.
  baseURL: string
  // Model id sent to the provider, e.g. gpt-4.1.
  model: string
  // Optional environment-variable override for the bearer token. The setup form
  // saves the key in the macOS Keychain; the key itself is never written here.
  apiKeyEnv?: string
  // Optional context window for the context meter (0/undefined = unknown).
  maxModelLen?: number
}

export interface CloudConfig {
  // Explicit OpenAI-compatible models offered on the startup screen. Empty by
  // default; cloud is opt-in and never contacted unless a model is chosen.
  models: CloudModelConfig[]
}

export interface OmlxConfig {
  // Preload (warm) the selected model in the background so the first turn isn't
  // a cold load. The model still loads lazily on the first request regardless.
  warmModels: boolean
  // Ask oMLX to stream prefill progress (return_progress) so long prompts show a
  // fill bar instead of a blank wait.
  prefillProgress: boolean
  // Use oMLX's tokenizer for accurate counts (falls back to a local estimate).
  tokenCounting: boolean
  // Enable semantic search over the workspace when an embedding engine exists.
  embeddings: boolean
}

export interface AgentConfig {
  // Max ms a stream may spend thinking (reasoning/prefill) before its first
  // visible content or tool call. On expiry the stream is aborted and the
  // model is asked to answer now (retried, then the turn stops). 0 = off.
  thinkingTimeoutMs: number
}

export interface RokaruConfig {
  baseURL: string
  systemPrompt: string
  agent: AgentConfig
  // Fixed height of the prompt box, in text rows (excluding the border).
  inputHeight: number
  sampling: SamplingConfig
  // Per-model sampling overrides, keyed by model id (the id oMLX reports).
  // Merged over `sampling` for that model.
  modelSampling: Record<string, Partial<SamplingConfig>>
  sandbox: SandboxConfig
  web: WebConfig
  mcp: McpConfig
  skills: SkillsConfig
  tools: ToolsConfig
  diagnostics: DiagnosticsConfig
  learning: LearningConfig
  ui: UiConfig
  omlx: OmlxConfig
  cloud: CloudConfig
  sessions: SessionsConfig
  // Ring the terminal bell when a turn finishes.
  notify: boolean
}

export const CONFIG_DIR = join(homedir(), ".config", "rokaru")
export const CONFIG_PATH = join(CONFIG_DIR, "config.json")
export const KEYCHAIN_SERVICE = "rokaru-omlx"
export const CLOUD_KEYCHAIN_SERVICE = "rokaru-cloud"

export const DEFAULT_SYSTEM_PROMPT = [
  "You are rokaru, a terse coding agent running against a local or cloud model.",
  "You operate in the user's current working directory; that is your workspace.",
  "Use the provided tools to inspect and modify files. Read before you edit.",
  "Prefer small, exact changes. Never invent file contents or fabricate results.",
  "Keep replies short and concrete; explain only what is needed.",
].join(" ")

export const DEFAULT_CONFIG: RokaruConfig = {
  baseURL: "http://127.0.0.1:8000/v1",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  agent: {
    thinkingTimeoutMs: 90_000,
  },
  inputHeight: 10,
  sampling: {
    temperature: 0.7,
    topP: 0.95,
    topK: 20,
    maxTokens: 4096,
    minP: 0.0,
    repetitionPenalty: 1.0,
    presencePenalty: 0.0,
  },
  modelSampling: {},
  sandbox: {
    extraWritePaths: [],
    network: false,
  },
  web: {
    enabled: false,
    searchURL: "https://search.brave.com/search?q={query}",
    maxResults: 5,
    maxBytes: 600_000,
    timeoutMs: 15_000,
    fetchOnlySearchResults: true,
    downloadMaxBytes: 268_435_456,
    downloadTimeoutMs: 300_000,
  },
  mcp: {
    servers: {},
    trimDescriptions: false,
  },
  skills: {},
  tools: {
    maxResultChars: 24_000,
    maxResultTokens: 6_000,
    // 0 = no limit. Kept high by default so long tasks aren't cut short.
    maxRounds: 100,
  },
  diagnostics: {
    enabled: true,
    command: "",
  },
  learning: {
    enabled: true,
    persist: false,
    minRuns: 3,
  },
  ui: {
    reduceMotion: false,
    highContrast: false,
    theme: "onyx",
  },
  omlx: {
    warmModels: true,
    prefillProgress: true,
    tokenCounting: true,
    embeddings: true,
  },
  cloud: {
    models: [],
  },
  sessions: {
    persist: true,
    maxPerProject: 50,
    maxAgeDays: 0,
  },
  notify: true,
}

function ensureDir(path: string): void {
  if (!existsSync(path)) mkdirSync(path, { recursive: true, mode: 0o700 })
  try {
    chmodSync(path, 0o700)
  } catch {
    // best effort
  }
}

function writePrivate(path: string, contents: string): void {
  writeFileSync(path, contents, { mode: 0o600 })
  try {
    chmodSync(path, 0o600)
  } catch {
    // best effort
  }
}

// Persist the config (used to remember UI preferences like the theme).
export function saveConfig(config: RokaruConfig): void {
  ensureDir(CONFIG_DIR)
  writePrivate(CONFIG_PATH, JSON.stringify(config, null, 2) + "\n")
}

function mergeConfig(partial: Partial<RokaruConfig>): RokaruConfig {
  return {
    baseURL: partial.baseURL ?? DEFAULT_CONFIG.baseURL,
    systemPrompt: partial.systemPrompt ?? DEFAULT_CONFIG.systemPrompt,
    agent: { ...DEFAULT_CONFIG.agent, ...(partial.agent ?? {}) },
    inputHeight: partial.inputHeight ?? DEFAULT_CONFIG.inputHeight,
    sampling: { ...DEFAULT_CONFIG.sampling, ...(partial.sampling ?? {}) },
    modelSampling: { ...DEFAULT_CONFIG.modelSampling, ...(partial.modelSampling ?? {}) },
    sandbox: { ...DEFAULT_CONFIG.sandbox, ...(partial.sandbox ?? {}) },
    web: { ...DEFAULT_CONFIG.web, ...(partial.web ?? {}) },
    mcp: {
      servers: { ...DEFAULT_CONFIG.mcp.servers, ...(partial.mcp?.servers ?? {}) },
      trimDescriptions: partial.mcp?.trimDescriptions ?? DEFAULT_CONFIG.mcp.trimDescriptions,
    },
    skills: { ...DEFAULT_CONFIG.skills, ...(partial.skills ?? {}) },
    tools: { ...DEFAULT_CONFIG.tools, ...(partial.tools ?? {}) },
    diagnostics: { ...DEFAULT_CONFIG.diagnostics, ...(partial.diagnostics ?? {}) },
    learning: { ...DEFAULT_CONFIG.learning, ...(partial.learning ?? {}) },
    ui: { ...DEFAULT_CONFIG.ui, ...(partial.ui ?? {}) },
    omlx: { ...DEFAULT_CONFIG.omlx, ...(partial.omlx ?? {}) },
    cloud: { models: partial.cloud?.models ?? DEFAULT_CONFIG.cloud.models },
    sessions: { ...DEFAULT_CONFIG.sessions, ...(partial.sessions ?? {}) },
    notify: partial.notify ?? DEFAULT_CONFIG.notify,
  }
}

// Merge global sampling with any per-model override. Pure; used by the agent
// for every request.
export function resolveSampling(config: RokaruConfig, model: string): SamplingConfig {
  const override = config.modelSampling[model]
  return override ? { ...config.sampling, ...override } : config.sampling
}

export function loadConfig(): RokaruConfig {
  ensureDir(CONFIG_DIR)
  if (!existsSync(CONFIG_PATH)) {
    writePrivate(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n")
    return { ...DEFAULT_CONFIG }
  }
  try {
    const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Partial<RokaruConfig>
    try {
      chmodSync(CONFIG_PATH, 0o600)
    } catch {
      // best effort
    }
    return mergeConfig(parsed)
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

function keychainKey(): string | undefined {
  const result = spawnSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
    { encoding: "utf8" },
  )
  if (result.status !== 0) return undefined
  const value = result.stdout.trim()
  return value.length > 0 ? value : undefined
}

// Resolution order: explicit env override, then macOS Keychain, then the
// documented local default. The key is never written to disk by rokaru.
export function resolveApiKey(): string {
  const fromEnv = process.env.ROKARU_OMLX_KEY ?? process.env.OMLX_LOCAL_KEY
  if (fromEnv && fromEnv.length > 0) return fromEnv
  return keychainKey() ?? "sk-omlx-local"
}

// Generic Keychain access for cloud keys. The secret goes in through stdin, not
// argv, so it does not show up in the process list while being saved.
export function keychainGet(service: string, account: string): string | undefined {
  const result = spawnSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", service, "-a", account, "-w"],
    { encoding: "utf8" },
  )
  if (result.status !== 0) return undefined
  const value = result.stdout.trim()
  return value.length > 0 ? value : undefined
}

export function keychainSet(service: string, account: string, secret: string): void {
  const value = secret.trim()
  if (value.length === 0) throw new Error("API key is empty")
  if (value.includes("\n") || value.includes("\r")) throw new Error("API key must be a single line")
  const result = spawnSync(
    "/usr/bin/security",
    ["add-generic-password", "-a", account, "-s", service, "-U", "-w"],
    { encoding: "utf8", input: `${value}\n${value}\n` },
  )
  if (result.status !== 0) {
    const detail = result.stderr.trim()
    throw new Error(detail.length > 0 ? detail : "could not save the API key to the macOS Keychain")
  }
}
