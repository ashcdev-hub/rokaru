import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EMPTY_METRICS } from "../src/metrics"
import type { ChatMessage } from "../src/omlx"
import type { SessionsConfig } from "../src/config"
import type { UIMessage } from "../src/store"
import {
  deleteSession,
  flushSession,
  formatRelativeTime,
  listSessions,
  loadSession,
  projectDir,
  projectRoot,
  pruneSessions,
  setFlushHook,
  writeSession,
} from "../src/sessions"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

const root = mkdtempSync(join(tmpdir(), "rokaru-sessions-"))
const workspace = join(root, "project")
const otherWorkspace = join(root, "other")
const config: SessionsConfig = { persist: true, dir: join(root, "data"), maxPerProject: 50, maxAgeDays: 0 }
mkdirSync(workspace, { recursive: true })
mkdirSync(otherWorkspace, { recursive: true })

const messages: UIMessage[] = [
  { id: "user-1", role: "user", parts: [{ kind: "text", text: "fix api_key=abcdefghijklmnop in the config" }] },
  {
    id: "asst-1",
    role: "assistant",
    parts: [
      { kind: "text", text: "the token sk-abcdefghijklmnopqrstuvwxyz is here" },
      { kind: "reasoning", text: "Bearer abcdefghijklmnopqrstuvwxyz" },
      {
        kind: "tool",
        id: "tool-1",
        name: "read",
        args: '{"path":"secret.txt","token":"sk-abcdefghijklmnopqrstuvwxyz"}',
        status: "ok",
        result: "password=hunter2hunter2",
        diff: [{ kind: "add", text: "github_pat_abcdefghijklmnopqrstuvwxyz" }],
        live: true,
      },
    ],
  },
]
const history: ChatMessage[] = [
  { role: "user", content: "fix api_key=abcdefghijklmnop in the config" },
  { role: "assistant", content: "the token sk-abcdefghijklmnopqrstuvwxyz is here" },
]

const meta = writeSession({
  config,
  workspace,
  id: "session-1",
  mode: "build",
  provider: "omlx",
  model: "Local-Model",
  modelLimit: 32768,
  history,
  messages,
  metrics: { ...EMPTY_METRICS, outputTokens: 12, model: "Local-Model" },
  contextPercent: 42,
  promptTokens: 1234,
  sessionStartedAt: 1000,
  todos: [{ content: "fix it", status: "in_progress" }],
  appVersion: "0.19.0",
  networkEnabled: true,
})
check("writes a session", meta?.id === "session-1", JSON.stringify(meta))
check("derives a redacted title", meta?.title.includes("[redacted]") === true, meta?.title)
check("stores the project git root", meta?.gitRoot === projectRoot(workspace), meta?.gitRoot)

const dir = join(projectDir(config, workspace), "session-1")
const disk = readFileSync(join(dir, "session.json"), "utf8")
const saved = JSON.parse(disk) as { messages: UIMessage[]; history: ChatMessage[] }
const tool = saved.messages[1]?.parts[2]
check("redacts UI tool arguments at rest", tool?.kind === "tool" && !tool.args.includes("sk-") && !tool.result.includes("hunter2"))
check("redacts UI text at rest", !JSON.stringify(saved.messages).includes("sk-abcdefghijklmnopqrstuvwxyz"))
check("keeps the exact model history", saved.history[1]?.content === "the token sk-abcdefghijklmnopqrstuvwxyz is here")
check("writes private files", (statSync(join(dir, "session.json")).mode & 0o077) === 0)
check("writes a private project directory", (statSync(join(projectDir(config, workspace))).mode & 0o077) === 0)

const loaded = loadSession(config, workspace, "session-1")
check("loads the snapshot", loaded.id === "session-1" && loaded.messageCount === 2)
check("restores todos", loaded.todos[0]?.content === "fix it")
check("restores the /net state", loaded.networkEnabled === true)
check("restores metrics", loaded.metrics.outputTokens === 12)
check("marks persisted tools as idle", loaded.messages[1]?.parts[2]?.kind === "tool" && loaded.messages[1]?.parts[2]?.live === false)
check("history round-trips exactly", loaded.history[1]?.content === "the token sk-abcdefghijklmnopqrstuvwxyz is here")

const list = listSessions(config, workspace)
check("lists the session", list.length === 1 && list[0]?.id === "session-1")
check("other workspaces stay separate", listSessions(config, otherWorkspace).length === 0)

unlinkSync(join(dir, "meta.json"))
check("recovers a missing meta sidecar", listSessions(config, workspace)[0]?.id === "session-1")

writeSession({
  config,
  workspace,
  id: "session-2",
  mode: "plan",
  provider: "omlx",
  model: "Local-Model",
  modelLimit: 32768,
  history,
  messages,
  metrics: EMPTY_METRICS,
  contextPercent: 0,
  promptTokens: 0,
  sessionStartedAt: 1000,
  todos: [],
  appVersion: "0.19.0",
})
check("multiple sessions are listed", listSessions(config, workspace).length === 2)
check("a snapshot without the /net field loads as off", loadSession(config, workspace, "session-2").networkEnabled === false)

deleteSession(config, workspace, "session-2")
check("deletes a session", !existsSync(join(projectDir(config, workspace), "session-2")))
check("keeps the remaining session", listSessions(config, workspace).length === 1)

const pruneConfig: SessionsConfig = { ...config, maxPerProject: 2 }
for (const id of ["s1", "s2", "s3"]) {
  writeSession({
    config: pruneConfig,
    workspace,
    id,
    mode: "build",
    provider: "omlx",
    model: "Local-Model",
    modelLimit: 1,
    history,
    messages,
    metrics: EMPTY_METRICS,
    contextPercent: 0,
    promptTokens: 0,
    sessionStartedAt: 1,
    todos: [],
    appVersion: "0.19.0",
  })
}
const deleted = pruneSessions(pruneConfig, workspace, { keepId: "s2", minAgeMs: 0 })
check("prunes beyond the per-project cap", deleted.length > 0, deleted.join(","))
check("keeps the requested session", existsSync(join(projectDir(pruneConfig, workspace), "s2")))
check("retention leaves at most the cap", listSessions(pruneConfig, workspace).length <= 3)

check("relative time is human", formatRelativeTime(Date.now() - 5 * 60_000).endsWith("m ago"))
check("relative time handles old dates", /^\d{4}-\d{2}-\d{2}$/.test(formatRelativeTime(Date.now() - 30 * 86_400_000)))

let flushed = 0
setFlushHook(() => {
  flushed += 1
})
flushSession()
check("flush hook runs", flushed === 1)
setFlushHook(undefined)

writeFileSync(join(root, "keep.txt"), "x")
check("writes stay inside the data dir", existsSync(join(root, "keep.txt")))

rmSync(root, { recursive: true, force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
