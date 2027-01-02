// On-disk session snapshots. Each session lives in its own project-scoped
// directory (keyed by the exact working directory) with a redacted UI
// transcript and the exact model-facing history, plus a small meta sidecar for
// fast listing. Nothing here is ever sent anywhere.

import { spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
  type Dirent,
} from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve } from "node:path"
import type { SessionsConfig } from "./config"
import { EMPTY_METRICS, type TurnMetrics } from "./metrics"
import type { ChatMessage } from "./omlx"
import { redactSecrets } from "./redact"
import { sanitizeTerminalText } from "./sanitize"
import type { Mode, TodoItem, UIMessage } from "./store"

export const SESSION_SCHEMA_VERSION = 1

// Keep a single image from bloating a snapshot, and cap the whole file. The
// transcript is best-effort: if it is too large to write safely, the save is
// refused instead of filling the disk.
const MAX_IMAGE_CHARS = 8 * 1024 * 1024
const MAX_SESSION_BYTES = 64 * 1024 * 1024

export interface SessionMeta {
  schemaVersion: number
  id: string
  title: string
  workspace: string
  gitRoot: string
  createdAt: number
  updatedAt: number
  mode: Mode
  provider: string
  model: string
  modelLimit: number
  messageCount: number
  bytes: number
  appVersion: string
}

export interface SessionSnapshot extends SessionMeta {
  history: ChatMessage[]
  messages: UIMessage[]
  metrics: TurnMetrics
  contextPercent: number
  promptTokens: number
  sessionStartedAt: number
  todos: TodoItem[]
  // Session network toggle (/net) at save time, restored on resume so a
  // resumed session keeps the capability state the user set. Snapshots
  // written before this field existed load as false.
  networkEnabled: boolean
}

export interface SessionWriteInput {
  config: SessionsConfig
  workspace: string
  id: string
  title?: string
  mode: Mode
  provider: string
  model: string
  modelLimit: number
  history: ChatMessage[]
  messages: UIMessage[]
  metrics: TurnMetrics
  contextPercent: number
  promptTokens: number
  sessionStartedAt: number
  todos: TodoItem[]
  appVersion: string
  networkEnabled?: boolean
}

export function newSessionId(): string {
  return randomUUID()
}

export function sessionsRoot(config: SessionsConfig): string {
  if (config.dir && config.dir.trim().length > 0) return resolve(config.dir)
  const env = process.env.ROKARU_DATA_DIR
  if (env && env.trim().length > 0) return resolve(env)
  const xdg = process.env.XDG_DATA_HOME
  const base = xdg && xdg.trim().length > 0 ? xdg : join(homedir(), ".local", "share")
  return join(base, "rokaru")
}

export function projectRoot(workspace: string): string {
  const absolute = resolve(workspace)
  try {
    return realpathSync(absolute)
  } catch {
    return absolute
  }
}

function projectKey(root: string): string {
  return createHash("sha256").update(root).digest("hex").slice(0, 16)
}

function projectSlug(root: string): string {
  const name = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
  return name.length > 0 ? name : "workspace"
}

export function projectDir(config: SessionsConfig, workspace: string): string {
  const root = projectRoot(workspace)
  return join(sessionsRoot(config), "sessions", `${projectSlug(root)}-${projectKey(root)}`)
}

function sessionDir(config: SessionsConfig, workspace: string, id: string): string {
  return join(projectDir(config, workspace), id)
}

function assertId(id: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(id)) throw new Error("invalid session id")
}

function gitRootOf(root: string): string {
  try {
    const result = spawnSync("git", ["-C", root, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 2_000,
    })
    if (result.status === 0) {
      const output = (result.stdout ?? "").trim()
      if (output.length > 0) return projectRoot(output)
    }
  } catch {
    // not a git repo (or git missing): the workspace is the root
  }
  return root
}

function ensurePrivateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  try {
    chmodSync(path, 0o700)
  } catch {
    // best effort
  }
}

function writeAtomic(path: string, contents: string): void {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`
  let fd: number | undefined
  try {
    fd = openSync(tmp, "w", 0o600)
    const buffer = Buffer.from(contents, "utf8")
    let offset = 0
    while (offset < buffer.length) {
      const written = writeSync(fd, buffer, offset)
      if (written <= 0) throw new Error("short write")
      offset += written
    }
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // best effort
    }
    renameSync(tmp, path)
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        // ignore
      }
    }
    try {
      unlinkSync(tmp)
    } catch {
      // ignore
    }
    throw err
  }
}

function sanitizeTitle(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 80)
}

function firstUserText(messages: UIMessage[]): string {
  for (const message of messages) {
    if (message.role !== "user") continue
    const text = message.parts
      .filter((part): part is { kind: "text"; text: string } => part.kind === "text")
      .map((part) => part.text)
      .join(" ")
    if (text.trim().length > 0) return text
  }
  return ""
}

function deriveTitle(messages: UIMessage[]): string {
  const text = sanitizeTitle(firstUserText(messages))
  return text.length > 0 ? redactSecrets(text) : "untitled session"
}

function savedPreviews(list?: string[]) {
  return Array.isArray(list) ? list.slice(0, 8).filter(url => typeof url === "string" && url.length <= MAX_IMAGE_CHARS && url.startsWith("data:image/")) : undefined
}

function redactMessage(message: UIMessage): UIMessage {
  return {
    ...message,
    previews: savedPreviews(message.previews),
    parts: message.parts.map((part) => {
      if (part.kind !== "tool") return { ...part, text: sanitizeTerminalText(redactSecrets(part.text)) }
      return {
        ...part,
        previews: savedPreviews(part.previews),
        args: sanitizeTerminalText(redactSecrets(part.args)),
        result: sanitizeTerminalText(redactSecrets(part.result)),
        diff: part.diff?.map((line) => ({ ...line, text: sanitizeTerminalText(redactSecrets(line.text)) })),
        live: false,
      }
    }),
    images: message.images ? message.images.filter((image) => image.length <= MAX_IMAGE_CHARS) : undefined,
  }
}

function normalizeMessage(message: UIMessage): UIMessage {
  return {
    ...message,
    previews: savedPreviews(message.previews),
    parts: message.parts.map((part) =>
      part.kind === "tool"
        ? {
            ...part,
            previews: savedPreviews(part.previews),
            args: sanitizeTerminalText(part.args),
            result: sanitizeTerminalText(part.result),
            diff: part.diff?.map((line) => ({ ...line, text: sanitizeTerminalText(line.text) })),
            live: false,
            status: part.status === "running" || part.status === "pending" ? "error" : part.status,
          }
        : { ...part, text: sanitizeTerminalText(part.text) },
    ),
    images: message.images ? message.images.filter((image) => image.length <= MAX_IMAGE_CHARS) : undefined,
  }
}

function normalizeHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (message): message is ChatMessage =>
      Boolean(message) &&
      typeof message === "object" &&
      ["system", "user", "assistant", "tool"].includes((message as ChatMessage).role) &&
      "content" in message,
  )
}

function metaFromSnapshot(snapshot: SessionSnapshot): SessionMeta {
  return {
    schemaVersion: snapshot.schemaVersion,
    id: snapshot.id,
    title: snapshot.title,
    workspace: snapshot.workspace,
    gitRoot: snapshot.gitRoot,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    mode: snapshot.mode,
    provider: snapshot.provider,
    model: snapshot.model,
    modelLimit: snapshot.modelLimit,
    messageCount: snapshot.messageCount,
    bytes: snapshot.bytes,
    appVersion: snapshot.appVersion,
  }
}

function isMeta(value: unknown): value is SessionMeta {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  return (
    typeof v.id === "string" &&
    typeof v.title === "string" &&
    typeof v.workspace === "string" &&
    typeof v.createdAt === "number" &&
    typeof v.updatedAt === "number" &&
    typeof v.mode === "string" &&
    typeof v.model === "string" &&
    typeof v.messageCount === "number"
  )
}

function readMeta(dir: string, expectedId: string): SessionMeta | undefined {
  const path = join(dir, "meta.json")
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
    if (!isMeta(parsed) || parsed.id !== expectedId) return undefined
    return parsed
  } catch {
    return undefined
  }
}

function readSnapshot(dir: string, expectedId: string): SessionSnapshot | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, "session.json"), "utf8")) as Partial<SessionSnapshot>
    if (parsed.id !== expectedId || !Array.isArray(parsed.messages) || !Array.isArray(parsed.history)) return undefined
    if (typeof parsed.workspace !== "string") return undefined
    const schemaVersion = typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : SESSION_SCHEMA_VERSION
    if (schemaVersion > SESSION_SCHEMA_VERSION) return undefined
    const bytes = (() => {
      try {
        return statSync(join(dir, "session.json")).size
      } catch {
        return 0
      }
    })()
    return {
      schemaVersion,
      id: parsed.id,
      title: typeof parsed.title === "string" ? parsed.title : "untitled session",
      workspace: parsed.workspace,
      gitRoot: typeof parsed.gitRoot === "string" ? parsed.gitRoot : parsed.workspace,
      createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : 0,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
      mode: parsed.mode === "plan" ? "plan" : "build",
      provider: typeof parsed.provider === "string" ? parsed.provider : "omlx",
      model: typeof parsed.model === "string" ? parsed.model : "",
      modelLimit: typeof parsed.modelLimit === "number" ? parsed.modelLimit : 0,
      messageCount: typeof parsed.messageCount === "number" ? parsed.messageCount : parsed.messages.length,
      bytes,
      appVersion: typeof parsed.appVersion === "string" ? parsed.appVersion : "",
      history: normalizeHistory(parsed.history),
      messages: parsed.messages.map(normalizeMessage),
      metrics: { ...EMPTY_METRICS, ...(parsed.metrics ?? {}) },
      contextPercent: typeof parsed.contextPercent === "number" ? parsed.contextPercent : 0,
      promptTokens: typeof parsed.promptTokens === "number" ? parsed.promptTokens : 0,
      sessionStartedAt: typeof parsed.sessionStartedAt === "number" ? parsed.sessionStartedAt : 0,
      todos: Array.isArray(parsed.todos)
        ? parsed.todos.filter(
            (todo): todo is TodoItem =>
              Boolean(todo) &&
              typeof todo === "object" &&
              typeof (todo as TodoItem).content === "string" &&
              ["pending", "in_progress", "completed", "blocked", "failed"].includes((todo as TodoItem).status),
          )
        : [],
      networkEnabled: parsed.networkEnabled === true,
    }
  } catch {
    return undefined
  }
}

export function listSessions(config: SessionsConfig, workspace: string): SessionMeta[] {
  const dir = projectDir(config, workspace)
  if (!existsSync(dir)) return []
  const root = projectRoot(workspace)
  const found: SessionMeta[] = []
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue
    const meta = readMeta(join(dir, entry.name), entry.name)
    if (meta && projectRoot(meta.workspace) === root) {
      found.push(meta)
      continue
    }
    const snapshot = readSnapshot(join(dir, entry.name), entry.name)
    if (snapshot && projectRoot(snapshot.workspace) === root) found.push(metaFromSnapshot(snapshot))
  }
  return found.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

export function loadSession(config: SessionsConfig, workspace: string, id: string): SessionSnapshot {
  assertId(id)
  const root = projectRoot(workspace)
  const dir = sessionDir(config, root, id)
  const snapshot = readSnapshot(dir, id)
  if (!snapshot) throw new Error("session file is missing or unreadable")
  if (projectRoot(snapshot.workspace) !== root) throw new Error("session belongs to a different workspace")
  return snapshot
}

export function writeSession(input: SessionWriteInput): SessionMeta | undefined {
  if (input.messages.length === 0) return undefined
  assertId(input.id)
  const root = projectRoot(input.workspace)
  const dir = sessionDir(input.config, root, input.id)
  ensurePrivateDir(dir)
  const existing = readMeta(dir, input.id)
  const now = Date.now()
  const title =
    existing?.title && existing.title.length > 0
      ? existing.title
      : redactSecrets(sanitizeTitle(input.title ?? "")) || deriveTitle(input.messages)
  const messages = input.messages.map(redactMessage)
  const snapshot: SessionSnapshot = {
    schemaVersion: SESSION_SCHEMA_VERSION,
    id: input.id,
    title,
    workspace: root,
    gitRoot: existing?.gitRoot ?? gitRootOf(root),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    mode: input.mode,
    provider: input.provider,
    model: input.model,
    modelLimit: input.modelLimit,
    messageCount: input.messages.length,
    bytes: 0,
    appVersion: input.appVersion,
    history: structuredClone(input.history),
    messages,
    metrics: input.metrics,
    contextPercent: input.contextPercent,
    promptTokens: input.promptTokens,
    sessionStartedAt: input.sessionStartedAt,
    todos: input.todos.map((todo) => ({ ...todo })),
    networkEnabled: input.networkEnabled === true,
  }
  let text = JSON.stringify(snapshot)
  if (Buffer.byteLength(text) > MAX_SESSION_BYTES) {
    // Images dominate oversized snapshots; drop them first, then refuse
    // rather than write an unbounded file.
    snapshot.messages = snapshot.messages.map((message) => ({ ...message, images: undefined, previews: undefined,
      parts: message.parts.map(part => part.kind === "tool" ? { ...part, previews: undefined } : part) }))
    text = JSON.stringify(snapshot)
    if (Buffer.byteLength(text) > MAX_SESSION_BYTES) {
      throw new Error("session snapshot exceeds 64 MB")
    }
  }
  snapshot.bytes = Buffer.byteLength(text)
  text = JSON.stringify(snapshot)
  writeAtomic(join(dir, "session.json"), text)
  const meta = metaFromSnapshot({ ...snapshot, bytes: Buffer.byteLength(text) })
  writeAtomic(join(dir, "meta.json"), JSON.stringify(meta))
  return meta
}

export function deleteSession(config: SessionsConfig, workspace: string, id: string): void {
  assertId(id)
  rmSync(sessionDir(config, workspace, id), { recursive: true, force: true })
}

export function pruneSessions(
  config: SessionsConfig,
  workspace: string,
  options: { keepId?: string; now?: number; minAgeMs?: number } = {},
): string[] {
  const now = options.now ?? Date.now()
  const minAge = options.minAgeMs ?? 5 * 60_000
  const all = listSessions(config, workspace)
  const keepId = options.keepId
  const kept = all.filter((meta) => meta.id === keepId)
  const others = all.filter((meta) => meta.id !== keepId)
  const max = Number.isFinite(config.maxPerProject) ? Math.max(0, Math.floor(config.maxPerProject)) : 0
  const countLimit = max > 0 ? Math.max(0, max - kept.length) : Number.POSITIVE_INFINITY
  const ageDays = Number.isFinite(config.maxAgeDays) ? config.maxAgeDays : 0
  const deleted: string[] = []
  others.forEach((meta, index) => {
    const tooMany = index >= countLimit
    const tooOld = ageDays > 0 && now - meta.updatedAt > ageDays * 86_400_000
    if ((tooMany || tooOld) && now - meta.updatedAt > minAge) {
      try {
        deleteSession(config, workspace, meta.id)
        deleted.push(meta.id)
      } catch {
        // a concurrent delete or permission error should not break startup
      }
    }
  })
  return deleted
}

let flushHook: (() => void) | undefined

export function setFlushHook(fn: (() => void) | undefined): void {
  flushHook = fn
}

export function flushSession(): void {
  try {
    flushHook?.()
  } catch {
    // exit paths must never throw
  }
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return ""
  const delta = Math.max(0, now - ts)
  if (delta < 60_000) return "just now"
  const minutes = Math.floor(delta / 60_000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(ts).toISOString().slice(0, 10)
}
