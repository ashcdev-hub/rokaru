/** @jsxImportSource @opentui/solid */
import { createSignal, onMount, Show, createEffect } from "solid-js"
import { useKeyboard, useRenderer, useSelectionHandler, useTerminalDimensions } from "@opentui/solid"
import { runTurn, compactHistory, resetHistory, replaceHistory, retryLastTurn, requestSoftStop, snapshotHistory, type TurnOptions } from "./agent"
import { clearProxyEnv } from "./guard"
import { installLifecycle, secureExit } from "./lifecycle"
import { isOmlxServerRunning, purgeOmlxSessionCache } from "./omlxCache"
import {
  collectDiskState,
  formatPrivacyReport,
  generateCanary,
  omlxRoot,
  scanForText,
  sendCanaryProbe,
} from "./privacyCheck"
import {
  chatCapableModels,
  findModelStatus,
  health,
  listModelStatus,
  listModels,
  loadModel,
  probeCapabilities,
  residentEvictionIds,
  resolveResidencyTarget,
  serverStatus,
  streamChat,
  unloadModel,
  type LoadResult,
  type ModelInfo,
} from "./omlx"
import { CONFIG_DIR, loadConfig, resolveApiKey, saveConfig } from "./config"
import * as learning from "./learning"
import { copyToClipboard } from "./clipboard"
import { COMMANDS, matchCommands, orderedMenuCommands, resolveCommandName } from "./commands"
import { imageDataUrl } from "./image"
import { applyMention, mentionMatches } from "./fileMentions"
import { formatTranscript } from "./transcriptText"
import { friendlyError } from "./errors"
import { listSnapshots, redoLast, undoLast, sessionChanges, revertChange } from "./undo"
import { connectServer, disconnectServer } from "./mcp"
import { registerDynamicTools, unregisterDynamicTools } from "./tools"
import { discoverSkills, invocableSkills } from "./skills"
import { detectGit } from "./git"
import { isAbsolute, resolve } from "node:path"
import { getTheme, activeThemeName, setCurrentTheme, addCustomTheme, themeNames, THEMES, THEME_ROLES, THEME_COLOURS } from "./theme"
import { VERSION } from "./version"
import * as store from "./store"
import { ModelPicker } from "./components/ModelPicker"
import { AsciiLogo } from "./components/AsciiLogo"
import { loadLogo } from "./ascii"
import { startupContentCols, startupContentRows } from "./startupLayout"
import { ChatView } from "./components/ChatView"
import { SwitchModel, type SwitchChoice } from "./components/SwitchModel"
import { CommandPalette, filterPaletteActions, type PaletteAction } from "./components/CommandPalette"
import { McpPanel } from "./components/McpPanel"
import { SkillsPanel } from "./components/SkillsPanel"
import { ChangesPanel } from "./components/ChangesPanel"
import { SessionsPanel } from "./components/SessionsPanel"
import {
  deleteSession,
  flushSession,
  listSessions,
  loadSession,
  newSessionId,
  pruneSessions,
  setFlushHook,
  writeSession,
  type SessionSnapshot,
} from "./sessions"
import {
  scrollTranscriptBy,
  scrollTranscriptPage,
  scrollTranscriptToBottom,
  scrollTranscriptToMessage,
  scrollTranscriptToTop,
} from "./components/MessageList"
import { ThemePanel } from "./components/ThemePanel"
import { StartupBackground } from "./components/StartupBackground"
import { CloudModelPicker, ProviderPicker } from "./components/ProviderPicker"
import { CloudSetup } from "./components/CloudSetup"
import { configuredCloudModels, findCloudModel, resolveCloudApiKey, resolveModelArgument, saveCloudApiKey, type CloudModel } from "./providers"
import type { InputHandle } from "./components/InputBox"
import type { CloudModelConfig } from "./config"

export type Phase = "provider" | "loading" | "pick" | "cloud-pick" | "cloud-form" | "ready" | "error"

export function App() {
  const renderer = useRenderer()
  const dims = useTerminalDimensions()
  const [userSidebar, setUserSidebar] = createSignal<boolean>()
  const [phase, setPhase] = createSignal<Phase>("provider")
  const [loadError, setLoadError] = createSignal<string>("")
  let controller: AbortController | undefined
  let activeCloud: CloudModel | undefined
  let cloudFormBack: "provider" | "cloud-pick" | "switch" = "provider"

  let config = loadConfig()
  const [cloudModels, setCloudModels] = createSignal<CloudModel[]>(configuredCloudModels(config.cloud))
  clearProxyEnv()
  const workspace = process.env.ROKARU_WORKSPACE || process.cwd()

  // A manual toggle overrides automatic hiding until the pane can no longer fit.
  createEffect(() => {
    const width = dims()?.width ?? 80
    store.setSidebarVisible(width >= 72 && (userSidebar() ?? width >= 80))
  })
  const toggleSidebar = () => {
    if (dims().width < 72) return store.showToast("sidebar needs at least 72 columns", "warn")
    setUserSidebar(!store.sidebarVisible())
  }

  let inputHandle: InputHandle | undefined
  const queued: { text: string; images?: store.PendingImage[] }[] = []
  const drainQueue = () => {
    if (busy() || controller) return
    if (store.status() === "error") {
      if (queued.length) store.showToast("queue paused · /queue to review", "warn")
      return
    }
    const next = queued.shift()
    if (next) send(next.text, next.images)
  }
  // Bumps on every model selection so an older ensureResident run bails out
  // instead of unloading a model a newer selection just loaded.
  let switchGen = 0
  const sentHistory: string[] = []
  let historyIndex = 0
  let navigating = false
  let lastRecalled = ""
  const mcpToolNames = new Map<string, string[]>()
  const updateMcpStatus = (name: string, patch: Partial<store.McpServerInfo>) => {
    store.setMcpServers((prev) => prev.map((server) => (server.name === name ? { ...server, ...patch } : server)))
  }

  const noColour = () => {
    const value = process.env.NO_COLOR
    return value !== undefined && value !== ""
  }

  // Resolve UI preferences before the first render so reduce-motion/contrast
  // take effect on the startup screen too.
  store.setReduceMotion(config.ui.reduceMotion || noColour())
  store.setTranscriptOptions(config.ui)
  store.setExpandTools(config.ui.compactOperations === false)
  if (config.ui.highContrast || noColour()) {
    setCurrentTheme("contrast")
  } else {
    // Restore the theme remembered from the last session (custom themes are
    // re-registered from config first).
    const savedCustom = config.ui.customTheme
    if (savedCustom && !THEMES[savedCustom.name]) addCustomTheme(savedCustom.name, savedCustom.palette)
    if (config.ui.theme) setCurrentTheme(config.ui.theme)
  }

  const loadModels = async () => {
    activeCloud = undefined
    store.setProvider("omlx")
    setPhase("loading")
    setLoadError("")
    // Probe health + model residency first; oMLX answers 503 while pinned models
    // preload, which is transient rather than an error.
    const client = { baseURL: config.baseURL, apiKey: resolveApiKey() }
    const [caps, info] = await Promise.all([probeCapabilities(client), serverStatus(client)])
    store.setServerHealth(caps.health)
    store.setModelStatus(caps.models)
    store.setEmbeddingModel(caps.embeddingModel)
    store.setOmlxVersion(info.version)
    try {
      const all = await listModels(client)
      const models = chatCapableModels(all)
      if (models.length === 0) {
        setLoadError(
          all.length > 0
            ? "oMLX has no chat-capable models installed. Load an LLM or VLM in oMLX, then press r to retry."
            : "oMLX returned no models. Load a model in oMLX, then press r to retry.",
        )
        setPhase("error")
        return
      }
      store.setModels(models)
      setPhase("pick")
    } catch (err) {
      setLoadError(
        caps.health.loading
          ? "oMLX is still loading models… press r to retry."
          : friendlyError(err, { baseURL: config.baseURL }),
      )
      setPhase("error")
    }
  }

  let lastSavedSignature = ""
  let saveErrorShown = false

  const persistSession = (options: { silent?: boolean } = {}) => {
    if (!config.sessions.persist) return
    const msgs = store.messages()
    if (msgs.length === 0) return
    const id = store.sessionId() || newSessionId()
    if (!store.sessionId()) store.setSessionId(id)
    const history = snapshotHistory()
    const last = msgs[msgs.length - 1]
    const lastHistory = history[history.length - 1]
    const lastHistorySize =
      typeof lastHistory?.content === "string"
        ? lastHistory.content.length
        : Array.isArray(lastHistory?.content)
          ? JSON.stringify(lastHistory.content).length
          : 0
    const signature = [
      id,
      msgs.length,
      last?.id ?? "",
      last?.parts
        .map((part) => (part.kind === "tool" ? part.args.length + part.result.length : part.text.length))
        .join(",") ?? "",
      history.length,
      lastHistory?.role ?? "",
      lastHistorySize,
      store.mode(),
      store.provider(),
      store.model(),
      store.modelLimit(),
      store.networkEnabled(),
    ].join("|")
    if (signature === lastSavedSignature) return
    try {
      const meta = writeSession({
        config: config.sessions,
        workspace,
        id,
        title: store.sessionTitle() || undefined,
        mode: store.mode(),
        provider: store.provider(),
        model: store.model(),
        modelLimit: store.modelLimit(),
        history,
        messages: msgs,
        metrics: store.metrics(),
        contextPercent: store.contextPercent(),
        promptTokens: store.promptTokens(),
        sessionStartedAt: store.sessionStartedAt() || Date.now(),
        todos: store.todos(),
        appVersion: VERSION,
        networkEnabled: store.networkEnabled(),
      })
      if (!meta) return
      lastSavedSignature = signature
      saveErrorShown = false
      store.setSessionTitle(meta.title)
    } catch (err) {
      if (!options.silent && !saveErrorShown) {
        saveErrorShown = true
        store.showToast(`session save failed: ${(err as Error).message}`, "error")
      }
    }
  }

  onMount(() => {
    installLifecycle(renderer)
    const session = newSessionId()
    store.setSessionId(session)
    store.setProvider("omlx")
    store.setSessionStartedAt(Date.now())
    store.setSessionPersist(config.sessions.persist)
    setFlushHook(() => persistSession({ silent: true }))
    if (config.sessions.persist) {
      try {
        pruneSessions(config.sessions, workspace, { keepId: session })
      } catch {
        // retention is best effort; never block launch on it
      }
    }
    store.setCommandRunner((text) => submit(text))
    store.setWorkspace(workspace)
    learning.configure({
      enabled: config.learning.enabled,
      persist: config.learning.persist,
      minRuns: config.learning.minRuns,
      path: `${CONFIG_DIR}/learning.json`,
    })
    const git = detectGit(workspace)
    if (git.branch.length > 0) store.setGitBranch(git.branch + (git.dirty ? "*" : ""))
    store.setWebEnabled(config.web?.enabled === true)
    if (config.web?.enabled) store.showToast("web access enabled (read-only)", "info")
    store.setNetworkEnabled(config.sandbox?.network === true)
    if (config.sandbox?.network === true)
      store.showToast("network enabled for bash (/net off)", "warn")
    // MCP servers are opt-in per session: never autostart, so a fresh launch
    // always has none connected (fast prompt, no extra tool schemas).
    const mcpEntries = Object.entries(config.mcp?.servers ?? {})
    store.setMcpServers(mcpEntries.map(([name]) => ({ name, status: "disabled" as const, tools: 0 })))
    // Skills are discovered once on launch (RAM only). They are a static set
    // for the session; reloading them is not needed.
    store.setSkillList(discoverSkills(config.skills, workspace))
  })

  const openCloudForm = (back: "provider" | "cloud-pick" | "switch") => {
    cloudFormBack = back
    setPhase("cloud-form")
  }

  const chooseProvider = (choice: "local" | "cloud") => {
    if (choice === "local") {
      void loadModels()
      return
    }
    config = loadConfig()
    const models = configuredCloudModels(config.cloud)
    setCloudModels(models)
    if (models.length > 0) setPhase("cloud-pick")
    else openCloudForm("provider")
  }

  const saveCloudModel = (entry: CloudModelConfig, apiKey: string) => {
    try {
      if (apiKey.length > 0) saveCloudApiKey(entry, apiKey)
      const latest = loadConfig()
      const existing = latest.cloud.models.findIndex(
        (candidate) => candidate.baseURL === entry.baseURL && candidate.model === entry.model,
      )
      if (existing >= 0) latest.cloud.models[existing] = entry
      else latest.cloud.models = [...latest.cloud.models, entry]
      saveConfig(latest)
      config = latest
      const models = configuredCloudModels(latest.cloud)
      setCloudModels(models)
      const saved = models.find((model) => model.baseURL === entry.baseURL && model.model === entry.model)
      if (cloudFormBack === "provider" && saved) chooseCloudModel(saved)
      else if (cloudFormBack === "switch" && saved) {
        store.setSwitchingModel(false)
        applyCloudModel(saved)
      } else setPhase("cloud-pick")
      store.showToast(`saved cloud model · ${entry.name ?? entry.model}`, "success")
    } catch (err) {
      store.showToast(`could not save cloud model: ${(err as Error).message}`, "error")
    }
  }

  const chooseCloudModel = (model: CloudModel) => {
    activeCloud = model
    store.setProvider("cloud")
    store.setModel(model.model)
    store.setModelLimit(model.maxModelLen)
    store.setModelStatus([])
    store.setServerHealth(undefined)
    store.setOmlxVersion(undefined)
    store.setModels([])
    setLoadError("")
    setPhase("ready")
    store.showToast(`cloud · ${model.name}`, "info")
  }

  const busy = () => {
    const s = store.status()
    return s === "thinking" || s === "streaming" || s === "tool" || s === "permission"
  }

  // Close the interrupt chooser if the turn finishes on its own.
  createEffect(() => {
    if (store.interruptMenu() && !busy()) store.setInterruptMenu(false)
  })

  // Best-effort warm-up so the first real prompt doesn't pay the model-load /
  // cold-prefill cost. Fired in the background; failures are ignored.
  const refreshModelStatus = async () => {
    if (activeCloud) return
    const client = { baseURL: config.baseURL, apiKey: resolveApiKey() }
    const [status, h] = await Promise.all([listModelStatus(client), health(client)])
    store.setModelStatus(status)
    // Re-probe health too: a 503 seen at startup (pinned models preloading)
    // must not stick as "oMLX loading models…" forever.
    store.setServerHealth(h)
  }

  const loadErrorToast = (modelId: string, result: LoadResult) => {
    const detail = (result.message ?? "").replace(/\s+/g, " ").trim().slice(0, 280)
    store.showToast(`couldn't load ${modelId}${detail ? ` · ${detail}` : ""}`, "error")
  }

  // oMLX 0.8.x frees memory asynchronously after an unload (HTTP 202) while
  // active streams drain. Poll until the physical model is actually gone so
  // the follow-up load doesn't race the free and hit 507/409.
  const waitForUnload = async (
    client: { baseURL: string; apiKey: string },
    id: string,
    alive: () => boolean,
    timeoutMs = 30_000,
  ) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const status = await listModelStatus(client)
      if (!alive()) return
      const stillLoaded = status.some((s) => (s.sourceModelId ?? s.id) === id && s.loaded)
      store.setModelStatus(status)
      if (!stillLoaded) return
      await new Promise((r) => setTimeout(r, 500))
    }
  }

  // Make sure the selected model is actually resident: load it, and if the
  // server says it won't fit (HTTP 507), evict the other resident models
  // first and retry once. Unloading never unpins — a pinned model still
  // autoloads on the next server restart.
  const ensureResident = async (modelId: string, gen: number) => {
    const client = { baseURL: config.baseURL, apiKey: resolveApiKey() }
    const alive = () => gen === switchGen
    const status = await listModelStatus(client)
    if (!alive()) return
    store.setModelStatus(status)
    // Resolve aliases/exposed profiles to the physical id that /load keys on,
    // and never try to warm virtual entries (non-chat models, tier aliases).
    const target = resolveResidencyTarget(status, modelId)
    if (target.virtual || target.loaded) return
    const load = await loadModel(client, target.id)
    if (!alive()) return
    if (load.ok) {
      await refreshModelStatus()
      return
    }
    const noRoom = load.status === 507 || /memory|ceiling|unload|507/i.test(load.message ?? "")
    if (!noRoom) {
      loadErrorToast(modelId, load)
      await refreshModelStatus()
      return
    }
    for (const id of residentEvictionIds(status, modelId)) {
      store.showToast(`unloading ${id} to free memory…`, "info")
      const result = await unloadModel(client, id)
      if (!alive()) return
      if (result.queued) await waitForUnload(client, id, alive)
    }
    const retry = await loadModel(client, target.id)
    if (!alive()) return
    if (!retry.ok) loadErrorToast(modelId, retry)
    await refreshModelStatus()
  }

  const warmUp = (modelId: string) => {
    if (activeCloud) return
    if (config.omlx?.warmModels === false) return
    const gen = ++switchGen
    store.setModelLoading(true)
    void (async () => {
      try {
        await ensureResident(modelId, gen)
      } finally {
        if (gen === switchGen) store.setModelLoading(false)
      }
    })()
  }

  // Switch to a configured cloud model mid-session. The next turn picks up the
  // new endpoint/key automatically because options() reads activeCloud per call.
  const applyCloudModel = (model: CloudModel) => {
    if (busy()) {
      store.showToast("busy — switch models when idle", "warn")
      return
    }
    if (resolveCloudApiKey(model).length === 0) {
      store.showToast(
        `no API key for ${model.name} · set ${model.apiKeyEnv} or re-add the model with a key`,
        "warn",
      )
      return
    }
    activeCloud = model
    store.setProvider("cloud")
    store.setModel(model.model)
    store.setModelLimit(model.maxModelLen)
    store.setModelStatus([])
    store.setServerHealth(undefined)
    store.setOmlxVersion(undefined)
    store.showToast(`cloud · ${model.name}`, "info")
  }

  // Switch back to a local oMLX model mid-session (from a cloud model).
  const applyLocalModel = (model: ModelInfo) => {
    activeCloud = undefined
    store.setProvider("omlx")
    applyModel(model)
  }

  const applyModel = (model: ModelInfo) => {
    if (busy()) {
      store.showToast("busy — switch models when idle", "warn")
      return
    }
    store.setModel(model.id)
    const entry = findModelStatus(store.modelStatus(), model.id)
    store.setModelLimit(entry?.maxContextWindow ?? model.maxModelLen)
    store.showToast(`model · ${model.id}`)
    warmUp(model.id)
  }

  const openModelPicker = () => {
    store.setSwitchingModel(true)
  }

  const options = (signal: AbortSignal): TurnOptions => ({
    baseURL: activeCloud?.baseURL ?? config.baseURL,
    apiKey: activeCloud ? resolveCloudApiKey(activeCloud) : resolveApiKey(),
    allowRemote: activeCloud !== undefined,
    model: store.model(),
    modelLimit: store.modelLimit(),
    config,
    workspace,
    signal,
    takeFollowUp: () => {
      const next = queued.shift()
      if (next) {
        sentHistory.push(next.text)
        historyIndex = sentHistory.length
      }
      return next
    },
    skills: invocableSkills(store.skillList()),
  })

  const menuMatches = () => {
    const value = store.inputValue()
    if (!value.startsWith("/") || value.includes(" ")) return []
    return orderedMenuCommands(value.slice(1), store.commandUsage())
  }

  const showHelp = () => {
    store.addInfoMessage(
      [
        "commands:",
        "  /model [name]   switch model (or open the picker)",
        "  /plan | /build   read-only planning mode / full editing mode",
        "  /image <path>   attach an image to your next message",
        "  /compact        summarise the conversation to free context",
        "  /undo [list]    revert the model's last file edit (or list the stack)",
        "  /redo           re-apply the last undone edit",
        "  /changes        review and revert files changed this session",
        "  /retry          re-run your last message and regenerate the reply",
        "  /tune           show the self-tuning scoreboard (which model works best)",
        "  /good | /bad     label the last turn to train the scoreboard",
        "  /allow-all      auto-approve all tool calls for this session (toggle)",
        "  /net [on|off]   toggle network access for bash commands (off by default)",
        "  /find <text>    search the conversation",
        "  /sessions       resume a saved session in this directory",
        "  /clear          start a new session (keeps the old one on disk)",
        "  /sidebar        toggle sidebar (ctrl+b)",
        "  /queue          inspect follow-ups · /queue clear to discard",
        "  /new            start a new session (keeps the old one on disk)",
        "  /help           show this list",
        "  /mcp            enable/disable MCP servers (all or each)",
        "  /skills         list available skills",
        "  /purge-cache    delete oMLX session KV-cache (server must be stopped)",
        "  /privacy-check  send a canary request and scan oMLX for leaked session data",
        "  /themes         switch colour theme",
        "  /exit           quit (saves the session; /quit works too)",
        "",
        "keys:  enter send · shift+enter newline · tab plan/build · esc interrupt",
        "       pgup/pgdn · shift+↑↓ scroll transcript · home/end top/bottom",
        "       ctrl+r reasoning · ctrl+o toggle tools · ctrl+y copy reply · ctrl+b sidebar",
        "       ctrl+a copy whole session · ctrl+x cancel running tool · ctrl+p commands · ctrl+c quit",
        "mouse: select any text to copy it to the clipboard",
      ].join("\n"),
    )
  }

  const findInTranscript = (query: string) => {
    const hits = store.findMessageHits(query)
    if (hits.length === 0) {
      store.addInfoMessage(`no matches for “${query}”`)
      return
    }
    store.setFindNav({ query, hits, at: 0 })
    // Defer so the (possibly windowed) transcript has re-rendered in full first.
    setTimeout(() => scrollTranscriptToMessage(hits[0] ?? 0), 0)
  }

  const stepFindNav = (delta: number) => {
    const nav = store.findNav()
    if (!nav || nav.hits.length === 0) return
    const at = (nav.at + delta + nav.hits.length) % nav.hits.length
    store.setFindNav({ ...nav, at })
    scrollTranscriptToMessage(nav.hits[at] ?? 0)
  }

  const newConversation = (message: string) => {
    if (busy()) return store.showToast("stop the current turn before starting a new session", "warn")
    queued.length = 0
    flushSession()
    store.resetSession()
    resetHistory()
    inputHandle?.clear()
    store.setInputValue("")
    sentHistory.length = 0
    historyIndex = 0
    navigating = false
    lastRecalled = ""
    store.setSessionId(newSessionId())
    store.setSessionStartedAt(Date.now())
    lastSavedSignature = ""
    saveErrorShown = false
    store.showToast(message)
  }

  const refreshSessions = () => {
    try {
      const list = listSessions(config.sessions, workspace)
      store.setSessionsList(
        list.map((meta) => ({
          id: meta.id,
          title: meta.title,
          updatedAt: meta.updatedAt,
          messageCount: meta.messageCount,
          model: meta.model,
          mode: meta.mode,
        })),
      )
      store.setSessionsIndex((index) => Math.min(index, Math.max(0, list.length - 1)))
      return list
    } catch (err) {
      store.setSessionsList([])
      store.showToast(`could not list sessions: ${(err as Error).message}`, "error")
      return []
    }
  }

  const openSessions = () => {
    // Browsing is fine mid-turn; resuming (and starting a new session from
    // the panel) stay busy-guarded below.
    if (!config.sessions.persist) {
      store.showToast("sessions are off (sessions.persist = false)", "info")
      return
    }
    refreshSessions()
    store.setSessionsDelete(undefined)
    store.setSessionsPanel(true)
  }

  const resumeSession = (id: string) => {
    if (busy()) {
      store.showToast("busy — try /sessions when idle", "warn")
      return
    }
    let snapshot: SessionSnapshot
    try {
      snapshot = loadSession(config.sessions, workspace, id)
    } catch (err) {
      store.showToast(`could not open session: ${(err as Error).message}`, "error")
      return
    }
    if (id === store.sessionId() && store.messages().length > 0) {
      store.setSessionsPanel(false)
      store.showToast("already in that session", "info")
      return
    }
    const provider = snapshot.provider || "omlx"
    const cloudResume =
      provider === "cloud"
        ? findCloudModel(configuredCloudModels(config.cloud), snapshot.model)
        : undefined
    if (provider === "cloud" && !cloudResume) {
      store.showToast("that cloud model is no longer configured", "warn")
      return
    }
    flushSession()
    store.resetSession()
    inputHandle?.clear()
    store.setInputValue("")
    sentHistory.length = 0
    historyIndex = 0
    navigating = false
    lastRecalled = ""
    replaceHistory(snapshot.history)
    store.setMessages(store.limitPreviews(snapshot.messages))
    store.adoptIdSeq(snapshot.messages)
    store.setMode(snapshot.mode)
    activeCloud = cloudResume
    store.setProvider(provider)
    store.setSessionId(snapshot.id)
    store.setSessionTitle(snapshot.title)
    store.setSessionStartedAt(Date.now())
    store.setPromptTokens(snapshot.promptTokens)
    store.setContextPercent(snapshot.contextPercent)
    store.setMetrics(snapshot.metrics)
    queued.length = 0
    store.setTodos(snapshot.todos)
    store.setNetworkEnabled(snapshot.networkEnabled === true)

    let unavailable = ""
    if (provider === "cloud" && cloudResume) {
      store.setModel(cloudResume.model)
      store.setModelLimit(cloudResume.maxModelLen || snapshot.modelLimit)
      store.setModelStatus([])
      store.setServerHealth(undefined)
      store.setOmlxVersion(undefined)
      store.setModels([])
    } else if (provider === "omlx" && snapshot.model.length > 0) {
      const statusEntry = findModelStatus(store.modelStatus(), snapshot.model)
      const modelId = statusEntry?.sourceModelId ?? statusEntry?.id ?? snapshot.model
      const available = store.models().find((entry) => entry.id === modelId)
      if (available) {
        store.setModel(available.id)
        store.setModelLimit(statusEntry?.maxContextWindow ?? available.maxModelLen)
        warmUp(available.id)
      } else if (store.model().length === 0) {
        store.setModel(snapshot.model)
        store.setModelLimit(snapshot.modelLimit)
      } else {
        unavailable = ` · ${snapshot.model} unavailable`
      }
    } else if (snapshot.model.length > 0) {
      store.setModel(snapshot.model)
      store.setModelLimit(snapshot.modelLimit)
    }

    lastSavedSignature = ""
    saveErrorShown = false
    store.setSessionsPanel(false)
    store.showToast(
      `resumed · ${snapshot.title}${unavailable}${snapshot.networkEnabled ? " · 🌐 network on" : ""}`,
      unavailable ? "warn" : "success",
    )
  }

  const deleteSessionById = (id: string) => {
    const item = store.sessionsList().find((entry) => entry.id === id)
    if (!item) return
    if (item.id === store.sessionId()) {
      store.setSessionsDelete(undefined)
      store.showToast("cannot delete the session currently open", "warn")
      return
    }
    try {
      deleteSession(config.sessions, workspace, item.id)
      store.setSessionsDelete(undefined)
      refreshSessions()
      store.showToast(`deleted · ${item.title}`, "info")
    } catch (err) {
      store.setSessionsDelete(undefined)
      store.showToast(`could not delete session: ${(err as Error).message}`, "error")
    }
  }

  // /clear and /new keep the current snapshot on disk and start fresh; nothing
  // is destroyed, so no confirmation is needed.
  const openChanges = () => {
    store.setChangesList(sessionChanges().map((change) => ({ path: change.path, edits: change.edits })))
    store.setChangesIndex(0)
    store.setChangesPanel(true)
  }

  const retry = () => {
    if (busy()) {
      store.showToast("busy — try /retry when idle", "warn")
      return
    }
    store.clearFindNav()
    scrollTranscriptToBottom()
    controller = new AbortController()
    void retryLastTurn(options(controller.signal)).finally(() => {
      if (controller?.signal.aborted) queued.length = 0
      controller = undefined
      persistSession()
      drainQueue()
    })
  }

  // Resolve the esc interrupt chooser: 0 stop now, 1 finish current tool then
  // stop, 2 continue. A manual stop discards any queued input so the user
  // gets a clean prompt instead of the queued text auto-sending afterwards.
  const resolveInterrupt = (choice: number) => {
    store.setInterruptMenu(false)
    if (choice === 0) {
      queued.length = 0
      controller?.abort()
    } else if (choice === 1) {
      queued.length = 0
      requestSoftStop()
      store.showToast("will stop after the current step", "info")
    }
  }

  const runPrivacyCheck = async () => {
    const model = store.model()
    if (!model) {
      store.showToast("select a model first", "warn")
      return
    }
    const canary = generateCanary()
    store.addInfoMessage(`privacy-check: sending a canary request to ${model}…`)
    const probe = new AbortController()
    const timeout = setTimeout(() => probe.abort(), 120_000)
    try {
      await sendCanaryProbe({ baseURL: config.baseURL, apiKey: resolveApiKey() }, model, canary, probe.signal)
    } catch (err) {
      store.addInfoMessage(
        `privacy-check: could not complete the probe request: ${friendlyError(err, {
          baseURL: config.baseURL,
          model,
        })}\nNo oMLX traffic to test, so no scan was run.`,
      )
      return
    } finally {
      clearTimeout(timeout)
    }
    const root = omlxRoot()
    const scan = scanForText(root, canary, { excludeDirs: ["models"] })
    const state = collectDiskState(root)
    store.addInfoMessage(formatPrivacyReport(canary, scan, state).message)
  }

  const suggestedCategories = new Set<string>()

  const tuneMessage = () => {
    const rows = learning.scoreboard()
    if (rows.length === 0) {
      return "tune: no outcomes recorded yet. Work on a few tasks, then use /good or /bad to label them."
    }
    const lines = ["tune scoreboard (wins/losses):"]
    for (const row of rows) {
      const rate = Math.round(learning.successRate(row) * 100)
      const label = learning.CATEGORY_LABELS[row.category]
      lines.push(`  ${label.padEnd(18)} ${row.model.padEnd(30)} ${row.wins}/${row.wins + row.losses}  ${rate}%`)
    }
    const best = learning.overallBest()
    if (best) {
      lines.push(`\nbest overall: ${best.model} (${Math.round(best.winRate * 100)}% over ${best.wins + best.losses} runs)`)
    }
    const category = learning.lastCategory()
    if (category) {
      const pick = learning.suggestion(category)
      if (pick) {
        lines.push(
          `for ${learning.CATEGORY_LABELS[category]}: try ${pick.model} at temp ${pick.sampling.temperature}, rep ${pick.sampling.repetitionPenalty} (${Math.round(pick.winRate * 100)}% over ${pick.runs})`,
        )
      }
    }
    lines.push("\nscorecard is in-memory only unless learning.persist is enabled; never stores prompt or code.")
    return lines.join("\n")
  }

  const runCommand = (raw: string) => {
    const [rawName, ...rest] = raw.slice(1).trim().split(/\s+/)
    const arg = rest.join(" ").trim()
    const name = resolveCommandName(rawName)
    const exact = COMMANDS.find((c) => c.name === name)
    const prefix = matchCommands(name)
    const spec = exact ?? (prefix.length === 1 ? prefix[0] : undefined)
    if (!spec) {
      if (prefix.length > 1) store.showToast(`ambiguous: ${prefix.map((c) => `/${c.name}`).join(", ")}`, "warn")
      else store.showToast(`unknown command: /${name}`, "warn")
      return
    }
    store.recordCommand(spec.name)
    switch (spec.name) {
      case "sidebar":
        toggleSidebar()
        return
      case "queue":
        if (arg === "clear") queued.length = 0
        store.showToast(queued.length ? queued.map((q, i) => `${i + 1}. ${q.text.slice(0, 60)}${q.images?.length ? ` (${q.images.length} images)` : ""}`).join(" · ") : "queue empty", "info")
        return
      case "model": {
        if (arg.length > 0) {
          const resolved = resolveModelArgument(arg, store.models(), cloudModels())
          if (resolved?.kind === "cloud") {
            store.setSwitchingModel(false)
            applyCloudModel(resolved.cloud)
          } else if (resolved?.kind === "local") {
            applyLocalModel(resolved.local)
          } else {
            store.showToast(`no model matching “${arg}”`, "warn")
          }
        } else {
          openModelPicker()
        }
        return
      }
      case "help":
        showHelp()
        return
      case "plan":
        store.setMode("plan")
        store.showToast("plan mode — read-only")
        return
      case "build":
        store.setMode("build")
        store.showToast("build mode")
        return
      case "find": {
        if (arg.length === 0) {
          store.showToast("usage: /find <text>")
          return
        }
        findInTranscript(arg)
        return
      }
      case "undo": {
        if (arg === "list") {
          const items = listSnapshots(10)
          store.addInfoMessage(
            items.length === 0
              ? "undo: nothing on the stack."
              : `undo stack (most recent first):\n${items.map((s) => `  ${s.label}  ${s.path}`).join("\n")}`,
          )
          return
        }
        const undone = undoLast()
        if (undone) learning.markUndone()
        store.showToast(undone ?? "nothing to undo")
        return
      }
      case "redo": {
        store.showToast(redoLast() ?? "nothing to redo")
        return
      }
      case "good": {
        learning.addFeedback("good")
        store.showToast("tune: noted as good")
        return
      }
      case "bad": {
        learning.addFeedback("bad")
        store.showToast("tune: noted as bad")
        return
      }
      case "tune": {
        store.addInfoMessage(tuneMessage())
        return
      }
      case "allow-all": {
        const next = !store.autoApprove()
        store.setAutoApprove(next)
        store.showToast(
          next ? "all tools auto-approved (this session)" : "tool approvals restored",
          next ? "warn" : "info",
        )
        return
      }
      case "net": {
        const want = arg.toLowerCase()
        if (want.length > 0 && want !== "on" && want !== "off") {
          store.showToast("usage: /net [on|off]")
          return
        }
        const next = want === "on" ? true : want === "off" ? false : !store.networkEnabled()
        store.setNetworkEnabled(next)
        store.showToast(
          next
            ? "network ON for bash"
            : "network OFF for bash",
          next ? "warn" : "info",
        )
        return
      }
      case "purge-cache": {
        if (isOmlxServerRunning()) {
          store.addInfoMessage(
            "purge-cache refused: omlx-server is running.\nStop the oMLX server first, then run /purge-cache again. Models, settings, logs and usage stats are never touched.",
          )
          return
        }
        const result = purgeOmlxSessionCache()
        if (result.refused) {
          store.addInfoMessage("purge-cache refused: could not confirm omlx-server is stopped.")
          return
        }
        const mb = (result.freedBytes / 1024 / 1024).toFixed(1)
        store.addInfoMessage(
          result.removed.length === 0
            ? "purge-cache: nothing to remove."
            : `purge-cache: removed ${result.removed.length} directorie(s), freed ${mb} MB of session KV-cache.\noMLX rebuilds it as needed; models, settings, logs and usage stats were untouched.`,
        )
        return
      }
      case "privacy-check": {
        if (store.provider() !== "omlx") {
          store.showToast("privacy-check only applies to a local oMLX model", "warn")
          return
        }
        if (busy()) {
          store.showToast("busy — try /privacy-check when idle", "warn")
          return
        }
        void runPrivacyCheck()
        return
      }
      case "exit":
        secureExit(renderer, 0)
        return
      case "mcp": {
        if (store.mcpServers().length === 0) {
          store.addInfoMessage(
            "mcp: no servers configured.\nAdd stdio servers under mcp.servers in ~/.config/rokaru/config.json.",
          )
          return
        }
        store.setMcpPanelIndex(0)
        store.setMcpPanel(true)
        return
      }
      case "skills": {
        if (store.skillList().length === 0) {
          store.addInfoMessage(
            "skills: none found.\nAdd a SKILL.md under ~/.config/rokaru/skills/<name>/ or .rokaru/skills/<name>/.",
          )
          return
        }
        store.setSkillPanelIndex(0)
        store.setSkillPanel(true)
        return
      }
      case "themes": {
        const names = themeNames()
        if (themePreviewBase === undefined) themePreviewBase = activeThemeName()
        const active = names.indexOf(activeThemeName())
        store.setThemeIndex(active >= 0 ? active : 0)
        store.setThemeCustom(false)
        store.setThemePanel(true)
        return
      }
      case "image": {
        if (arg.length === 0) {
          store.showToast("usage: /image <path-to-image>")
          return
        }
        const target = isAbsolute(arg) ? arg : resolve(workspace, arg)
        try {
          const { dataUrl } = imageDataUrl(target)
          if (inputHandle) inputHandle.attachImage(arg, dataUrl)
          else store.addPendingImage({ name: arg, dataUrl })
        } catch (err) {
          store.showToast(`image: ${(err as Error).message}`, "error")
        }
        return
      }
      case "changes": {
        openChanges()
        return
      }
      case "retry": {
        retry()
        return
      }
      case "sessions":
        openSessions()
        return
      case "clear":
      case "new":
        newConversation("new session — /sessions to resume")
        return
      case "compact": {
        if (busy()) {
          store.showToast("busy — try /compact when idle", "warn")
          return
        }
        const controller = new AbortController()
        store.setStatus("thinking")
        store.setStatusDetail("summarising conversation")
        store.showToast("summarising conversation to free context…", "info")
        void compactHistory(options(controller.signal)).finally(() => {
          store.setStatus("idle")
          store.setStatusDetail("")
          persistSession()
          drainQueue()
        })
        return
      }
    }
  }

  // Copy the entire session (all messages, tool calls and results) to the
  // clipboard. Bound to ctrl+a.
  const copySession = () => {
    const text = formatTranscript(store.messages(), { workspace: store.workspace(), model: store.model() })
    if (text.trim().length === 0) {
      store.showToast("nothing to copy", "info")
      return
    }
    copyToClipboard(text)
    store.showToast("copied the whole session")
  }

  const copyLastResponse = () => {
    const last = [...store.messages()].reverse().find((m) => m.role === "assistant")
    const committed = last
      ? last.parts
          .filter((p) => p.kind === "text")
          .map((p) => (p as { text: string }).text)
          .join("\n")
      : ""
    const buffer = store.streamBuffer()
    const tail = buffer && last && buffer.messageId === last.id && buffer.kind === "text" ? buffer.text : ""
    const text = [committed, tail].filter((s) => s.length > 0).join("\n").trim()
    if (text.length > 0) {
      copyToClipboard(text)
      store.showToast("copied last response")
    } else {
      store.showToast("nothing to copy", "info")
    }
  }

  const paletteActions = (): (PaletteAction & { run: () => void })[] => [
    ...COMMANDS.map((command) => ({
      label: `/${command.name}`,
      description: command.description,
      category: "commands",
      run: () => {
        store.setPalette(false)
        if (command.name === "model") {
          openModelPicker()
        } else if (command.name === "image" || command.name === "find") {
          store.setInputPrefill(`/${command.name} `)
        } else {
          runCommand(`/${command.name}`)
        }
      },
    })),
    {
      label: store.mode() === "plan" ? "switch to build mode" : "switch to plan mode",
      description: "toggle read-only planning",
      category: "view",
      shortcut: "tab",
      run: () => {
        store.setPalette(false)
        store.setMode(store.mode() === "plan" ? "build" : "plan")
      },
    },
    {
      label: "toggle reasoning",
      description: "show/hide all thinking",
      category: "view",
      shortcut: "ctrl+r",
      run: () => {
        store.setPalette(false)
        store.setShowReasoning(!store.showReasoning())
      },
    },
    {
      label: "expand/collapse tool output",
      description: "toggle expanded tool output",
      category: "view",
      shortcut: "ctrl+o",
      run: () => {
        store.setPalette(false)
        store.setExpandTools(!store.expandTools())
      },
    },
    {
      label: "copy last response",
      description: "copy the most recent reply",
      category: "view",
      shortcut: "ctrl+y",
      run: () => {
        store.setPalette(false)
        copyLastResponse()
      },
    },
    {
      label: "copy whole session",
      description: "copy the full transcript to the clipboard",
      category: "view",
      shortcut: "ctrl+a",
      run: () => {
        store.setPalette(false)
        copySession()
      },
    },
    {
      label: store.sidebarVisible() ? "hide sidebar" : "show sidebar",
      description: "toggle the sidebar panel",
      category: "view",
      shortcut: "ctrl+b",
      run: () => {
        store.setPalette(false)
        toggleSidebar()
      },
    },
    {
      label: "retry last message",
      description: "regenerate the last reply",
      category: "session",
      run: () => {
        store.setPalette(false)
        retry()
      },
    },
    {
      label: "sessions this directory",
      description: "resume a saved session snapshot",
      category: "session",
      run: () => {
        store.setPalette(false)
        openSessions()
      },
    },
    {
      label: "changes this session",
      description: "review and revert edited files",
      category: "session",
      run: () => {
        store.setPalette(false)
        openChanges()
      },
    },
    {
      label: "quit",
      description: "exit rokaru (saves the session)",
      category: "session",
      run: () => secureExit(renderer, 130),
    },
  ]

  const visiblePaletteActions = () => filterPaletteActions(paletteActions(), store.paletteQuery())

  // MCP servers are toggled here, per session only (never autostarted).
  const disableMcpByName = (name: string) => {
    disconnectServer(name)
    unregisterDynamicTools(mcpToolNames.get(name) ?? [])
    mcpToolNames.delete(name)
    updateMcpStatus(name, { status: "disabled", tools: 0, error: undefined })
  }

  const enableMcpByName = async (name: string) => {
    const serverConfig = config.mcp?.servers?.[name]
    if (!serverConfig) return
    updateMcpStatus(name, { status: "connecting", tools: 0, error: undefined })
    const result = await connectServer(name, serverConfig, {
      trimDescriptions: config.mcp.trimDescriptions === true,
    })
    if (result.error) {
      updateMcpStatus(name, { status: "error", tools: 0, error: result.error })
      store.showToast(`mcp ${name}: ${result.error}`, "error")
    } else {
      registerDynamicTools(result.tools)
      mcpToolNames.set(name, result.toolNames)
      updateMcpStatus(name, { status: "connected", tools: result.tools.length })
      store.showToast(`mcp ${name}: ${result.tools.length} tools`)
    }
  }

  // Individual toggle: turn a connected server off, or (re)connect anything else.
  const toggleMcpByName = async (name: string) => {
    const entry = store.mcpServers().find((server) => server.name === name)
    if (!entry) return
    if (entry.status === "connected") {
      disableMcpByName(name)
      store.showToast(`mcp ${name}: off`, "info")
      return
    }
    await enableMcpByName(name)
  }

  const toggleMcp = (index: number) => {
    const entry = store.mcpServers()[index]
    if (entry) void toggleMcpByName(entry.name)
  }

  // All-or-nothing: enable every server, or turn them all off if any is on.
  const toggleAllMcp = async () => {
    const servers = store.mcpServers()
    if (servers.length === 0) return
    const anyOn = servers.some((server) => server.status !== "disabled")
    if (anyOn) {
      for (const server of servers) {
        if (server.status !== "disabled") disableMcpByName(server.name)
      }
      store.showToast("mcp: all off", "info")
    } else {
      for (const server of servers) await enableMcpByName(server.name)
      store.showToast("mcp: all on")
    }
  }

  // Theme editor actions (keyboard-driven from the /themes panel).
  // Remember the chosen theme in config so it's restored next session.
  const rememberTheme = (name: string) => {
    config.ui.theme = name
    saveConfig(config)
  }

  // Browsing themes previews each one live on the chat behind the panel.
  // The theme active when /themes opened is the fallback restored on esc;
  // config is only written when a theme is actually applied (enter).
  let themePreviewBase: string | undefined

  const previewThemeAt = (index: number) => {
    if (themePreviewBase === undefined) return
    const names = themeNames()
    // The "+ new theme" row has no palette to preview: show the base theme.
    setCurrentTheme(index < names.length ? names[index] : themePreviewBase)
  }

  const revertThemePreview = () => {
    if (themePreviewBase !== undefined) setCurrentTheme(themePreviewBase)
    themePreviewBase = undefined
  }

  const applyTheme = (name: string) => {
    themePreviewBase = undefined
    if (setCurrentTheme(name)) {
      rememberTheme(name)
      store.showToast(`theme · ${name}`)
    }
    store.setThemePanel(false)
  }

  const startCustomTheme = () => {
    store.setThemeDraft({ ...getTheme() })
    store.setThemeCustomRole(0)
    store.setThemeCustom(true)
  }

  const cancelCustomTheme = () => {
    store.setThemeCustom(false)
    store.setThemeDraft(undefined)
  }

  const cycleThemeRole = (delta: number) => {
    const draft = store.themeDraft()
    if (!draft) return
    const role = THEME_ROLES[store.themeCustomRole()]
    const at = THEME_COLOURS.indexOf(draft[role])
    const next =
      at === -1 ? (delta > 0 ? 0 : THEME_COLOURS.length - 1) : (at + delta + THEME_COLOURS.length) % THEME_COLOURS.length
    store.setThemeDraft({ ...draft, [role]: THEME_COLOURS[next] })
  }

  const saveCustomTheme = () => {
    const draft = store.themeDraft()
    if (!draft) return
    let name = "custom"
    let n = 2
    while (THEMES[name]) name = `custom-${n++}`
    if (!addCustomTheme(name, draft)) {
      store.showToast("could not create theme", "error")
      return
    }
    setCurrentTheme(name)
    themePreviewBase = undefined
    // Save the custom palette so it survives a restart.
    config.ui.customTheme = { name, palette: { ...draft } }
    rememberTheme(name)
    cancelCustomTheme()
    store.setThemePanel(false)
    store.showToast(`theme · ${name} (created)`)
  }

  const send = (text: string, inlineImages?: { name: string; dataUrl: string }[]) => {
    const attachments = inlineImages ?? store.pendingImages()
    store.clearPendingImages()
    store.clearFindNav()
    scrollTranscriptToBottom()
    sentHistory.push(text)
    historyIndex = sentHistory.length
    navigating = false
    lastRecalled = ""
    controller = new AbortController()
    void runTurn({ ...options(controller.signal), attachments }, text).finally(() => {
      if (controller?.signal.aborted) queued.length = 0
      controller = undefined
      persistSession()
      const category = learning.lastCategory()
      if (category && !suggestedCategories.has(category)) {
        const pick = learning.suggestion(category)
        if (pick && pick.model !== store.model()) {
          suggestedCategories.add(category)
          store.showToast(`tune: ${pick.model} scores better for ${learning.CATEGORY_LABELS[category]} · /tune`, "info")
        }
      }
      drainQueue()
    })
  }

  const submit = (text: string, images?: { name: string; dataUrl: string }[]) => {
    const full = text.trim()
    // Slash commands run immediately, even mid-turn (menus stay usable);
    // plain text keeps the queue-while-busy behaviour.
    if (full.startsWith("/")) {
      runCommand(full)
      return
    }
    if (busy() || controller) {
      queued.push({ text: full, images: images ?? store.pendingImages() })
      store.clearPendingImages()
      store.showToast(`Queued ${queued.length} · ${full.slice(0, 50) || "image"} · /queue`, "info")
      return
    }
    send(full, images)
  }

  const recall = (delta: number) => {
    if (!inputHandle || sentHistory.length === 0) return
    historyIndex = Math.max(0, Math.min(sentHistory.length, historyIndex + delta))
    navigating = true
    const text = historyIndex >= sentHistory.length ? "" : sentHistory[historyIndex]
    lastRecalled = text
    inputHandle.setText(text)
  }

  const onContentChange = (value: string) => {
    // A programmatic recall sets `lastRecalled`; anything else is the user
    // typing, which resets the history cursor.
    if (value !== lastRecalled) {
      historyIndex = sentHistory.length
      navigating = false
      lastRecalled = ""
    }
    store.setInputValue(value)
    store.setMenuIndex(0)
    store.setMentionIndex(0)
  }

  // Auto-copy any text selection to the clipboard, with a small toast.
  let lastCopied = ""
  useSelectionHandler((selection) => {
    const text = selection.getSelectedText()
    if (!text || text.trim().length === 0) {
      lastCopied = ""
      return
    }
    if (text === lastCopied) return
    lastCopied = text
    copyToClipboard(text)
    store.showToast("copied to clipboard")
  })

  useKeyboard((key) => {
    if (key.ctrl && key.name === "c") {
      secureExit(renderer, 130)
      return
    }

    if (store.switchingModel()) {
      if (key.name === "escape") {
        key.preventDefault()
        store.setSwitchingModel(false)
      }
      return
    }

    if (key.ctrl && key.name === "r") {
      key.preventDefault()
      store.setShowReasoning(!store.showReasoning())
      return
    }

    if (key.ctrl && key.name === "o") {
      key.preventDefault()
      store.setExpandTools(!store.expandTools())
      return
    }

    if (key.ctrl && key.name === "y") {
      key.preventDefault()
      copyLastResponse()
      return
    }

    if (key.ctrl && key.name === "a") {
      key.preventDefault()
      copySession()
      return
    }

    if (key.ctrl && key.name === "b") {
      key.preventDefault()
      toggleSidebar()
      return
    }

    if (key.ctrl && key.name === "x") {
      key.preventDefault()
      const toolId = store.lastRunningToolId()
      if (toolId && store.cancelTool(toolId)) store.showToast("cancelling tool…", "info")
      else store.showToast("no running tool to cancel", "info")
      return
    }

    // Resize the prompt (session-only). Some terminals don't report ctrl+arrows.
    if (key.ctrl && (key.name === "up" || key.name === "down")) {
      key.preventDefault()
      const base = store.inputHeightOverride() ?? config.inputHeight
      const next = Math.max(4, Math.min(20, base + (key.name === "up" ? 1 : -1)))
      store.setInputHeightOverride(next)
      store.showToast(`input height: ${next} rows`, "info")
      return
    }

    // Cloud model picker: esc backs out, a opens the setup form.
    if (phase() === "cloud-pick") {
      if (key.name === "escape") {
        key.preventDefault()
        setPhase("provider")
        return
      }
      if (key.name === "a" && !key.ctrl && !key.meta) {
        key.preventDefault()
        openCloudForm("cloud-pick")
        return
      }
    }

    // Startup screen: retry loading models after a failure.
    if (phase() === "error" && key.name === "r" && !key.ctrl && !key.meta) {
      key.preventDefault()
      void loadModels()
      return
    }

    if (key.ctrl && key.name === "p") {
      key.preventDefault()
      if (store.palette()) {
        store.setPalette(false)
        store.setPaletteQuery("")
      } else {
        store.setPaletteIndex(0)
        store.setPaletteQuery("")
        store.setPalette(true)
      }
      return
    }

    // While busy, esc opens the interrupt chooser ahead of the overlay
    // panels below (they're usable mid-turn, so their esc handlers would
    // otherwise swallow the first esc(s) just closing the panel).
    // Permission/question/confirm keep their own esc semantics below.
    if (busy() && !store.permission() && !store.question() && !store.confirmRequest()) {
      if (store.interruptMenu()) {
        if (key.name === "escape") {
          key.preventDefault()
          // A second esc while the chooser is open means "stop now" (same as
          // pressing 1): abort the turn and return to a clean prompt.
          resolveInterrupt(0)
        } else if (key.name === "up") {
          key.preventDefault()
          store.moveInterruptIndex(-1)
        } else if (key.name === "down") {
          key.preventDefault()
          store.moveInterruptIndex(1)
        } else if (/^[1-3]$/.test(key.name ?? "")) {
          key.preventDefault()
          resolveInterrupt(Number(key.name) - 1)
        } else if (key.name === "return" || key.name === "enter") {
          key.preventDefault()
          resolveInterrupt(store.interruptIndex())
        }
        return
      }
      if (key.name === "escape") {
        key.preventDefault()
        store.setInterruptIndex(0)
        store.setInterruptMenu(true)
        return
      }
    }

    if (store.palette()) {
      if (key.ctrl || key.meta) return
      const actions = visiblePaletteActions()
      if (key.name === "escape") {
        key.preventDefault()
        store.setPalette(false)
        store.setPaletteQuery("")
      } else if (key.name === "up") {
        key.preventDefault()
        store.setPaletteIndex(Math.max(0, store.paletteIndex() - 1))
      } else if (key.name === "down") {
        key.preventDefault()
        store.setPaletteIndex(Math.min(Math.max(0, actions.length - 1), store.paletteIndex() + 1))
      } else if (key.name === "return" || key.name === "enter") {
        key.preventDefault()
        actions[store.paletteIndex()]?.run()
      } else if (key.name === "backspace" || key.name === "delete") {
        key.preventDefault()
        store.setPaletteQuery(store.paletteQuery().slice(0, -1))
        store.setPaletteIndex(0)
      } else if (key.name === "space" || (key.name !== undefined && key.name.length === 1)) {
        key.preventDefault()
        store.setPaletteQuery(store.paletteQuery() + (key.name === "space" ? " " : (key.name ?? "")))
        store.setPaletteIndex(0)
      }
      return
    }

    if (store.sessionsPanel()) {
      if (key.ctrl || key.meta) return
      const deleting = store.sessionsDelete()
      if (deleting) {
        if (key.name === "y") {
          key.preventDefault()
          deleteSessionById(deleting.id)
        } else if (key.name === "n" || key.name === "escape") {
          key.preventDefault()
          store.setSessionsDelete(undefined)
        }
        return
      }
      const list = store.sessionsList()
      if (key.name === "escape") {
        key.preventDefault()
        store.setSessionsPanel(false)
      } else if (key.name === "up") {
        key.preventDefault()
        store.setSessionsIndex(Math.max(0, store.sessionsIndex() - 1))
      } else if (key.name === "down") {
        key.preventDefault()
        store.setSessionsIndex(Math.min(Math.max(0, list.length - 1), store.sessionsIndex() + 1))
      } else if (key.name === "return" || key.name === "enter") {
        key.preventDefault()
        const item = list[store.sessionsIndex()]
        if (item) resumeSession(item.id)
      } else if (key.name === "n") {
        key.preventDefault()
        if (busy()) {
          store.showToast("busy — try /sessions when idle", "warn")
          return
        }
        store.setSessionsPanel(false)
        newConversation("new session — /sessions to resume")
      } else if (key.name === "d") {
        key.preventDefault()
        const item = list[store.sessionsIndex()]
        if (!item) return
        if (item.id === store.sessionId()) {
          store.showToast("cannot delete the session currently open", "warn")
          return
        }
        store.setSessionsDelete({ id: item.id, title: item.title })
      }
      return
    }

    if (store.mcpPanel()) {
      const list = store.mcpServers()
      // Index 0 is the "all servers" row; servers start at 1.
      if (key.name === "escape") {
        key.preventDefault()
        store.setMcpPanel(false)
      } else if (key.name === "up") {
        key.preventDefault()
        store.setMcpPanelIndex(Math.max(0, store.mcpPanelIndex() - 1))
      } else if (key.name === "down") {
        key.preventDefault()
        store.setMcpPanelIndex(Math.min(list.length, store.mcpPanelIndex() + 1))
      } else if (key.name === "return" || key.name === "enter" || key.name === "space") {
        key.preventDefault()
        if (store.mcpPanelIndex() === 0) void toggleAllMcp()
        else toggleMcp(store.mcpPanelIndex() - 1)
      }
      return
    }

    if (store.skillPanel()) {
      const list = store.skillList()
      if (key.name === "escape") {
        key.preventDefault()
        store.setSkillPanel(false)
      } else if (key.name === "up") {
        key.preventDefault()
        store.setSkillPanelIndex(Math.max(0, store.skillPanelIndex() - 1))
      } else if (key.name === "down") {
        key.preventDefault()
        store.setSkillPanelIndex(Math.min(Math.max(0, list.length - 1), store.skillPanelIndex() + 1))
      }
      return
    }

    if (store.themePanel()) {
      if (store.themeCustom()) {
        if (key.name === "escape") {
          key.preventDefault()
          cancelCustomTheme()
        } else if (key.name === "up") {
          key.preventDefault()
          store.setThemeCustomRole(Math.max(0, store.themeCustomRole() - 1))
        } else if (key.name === "down") {
          key.preventDefault()
          store.setThemeCustomRole(Math.min(THEME_ROLES.length - 1, store.themeCustomRole() + 1))
        } else if (key.name === "left") {
          key.preventDefault()
          cycleThemeRole(-1)
        } else if (key.name === "right") {
          key.preventDefault()
          cycleThemeRole(1)
        } else if (key.name === "return" || key.name === "enter") {
          key.preventDefault()
          saveCustomTheme()
        }
      } else {
        const names = themeNames()
        const rows = names.length + 1
        if (key.name === "escape") {
          key.preventDefault()
          revertThemePreview()
          store.setThemePanel(false)
        } else if (key.name === "up") {
          key.preventDefault()
          const next = Math.max(0, store.themeIndex() - 1)
          store.setThemeIndex(next)
          previewThemeAt(next)
        } else if (key.name === "down") {
          key.preventDefault()
          const next = Math.min(rows - 1, store.themeIndex() + 1)
          store.setThemeIndex(next)
          previewThemeAt(next)
        } else if (key.name === "return" || key.name === "enter") {
          key.preventDefault()
          const index = store.themeIndex()
          if (index >= names.length) startCustomTheme()
          else applyTheme(names[index])
        }
      }
      return
    }

    if (store.changesPanel()) {
      const list = store.changesList()
      if (key.name === "escape") {
        key.preventDefault()
        store.setChangesPanel(false)
      } else if (key.name === "up") {
        key.preventDefault()
        store.setChangesIndex(Math.max(0, store.changesIndex() - 1))
      } else if (key.name === "down") {
        key.preventDefault()
        store.setChangesIndex(Math.min(Math.max(0, list.length - 1), store.changesIndex() + 1))
      } else if (key.name === "return" || key.name === "enter") {
        key.preventDefault()
        const entry = list[store.changesIndex()]
        if (entry && revertChange(entry.path)) {
          const next = sessionChanges().map((change) => ({ path: change.path, edits: change.edits }))
          store.setChangesList(next)
          store.setChangesIndex(Math.min(store.changesIndex(), Math.max(0, next.length - 1)))
          store.showToast(`reverted ${entry.path}`)
          if (next.length === 0) store.setChangesPanel(false)
        }
      }
      return
    }

    if (store.confirmRequest()) {
      if (key.name === "y") {
        key.preventDefault()
        store.answerConfirm(true)
      } else if (key.name === "n" || key.name === "escape") {
        key.preventDefault()
        store.answerConfirm(false)
      }
      return
    }

    const pending = store.permission()
    if (pending) {
      if (key.name === "up") {
        key.preventDefault()
        store.movePermissionChoice(-1)
      } else if (key.name === "down") {
        key.preventDefault()
        store.movePermissionChoice(1)
      } else if (key.name === "return" || key.name === "enter") {
        key.preventDefault()
        store.answerPermission(store.PERMISSION_DECISIONS[store.permissionChoice()] ?? "deny")
      } else if (key.name === "a" && key.shift) {
        key.preventDefault()
        store.answerPermission("all")
      } else if (key.name === "y") {
        key.preventDefault()
        store.answerPermission("once")
      } else if (key.name === "a") {
        key.preventDefault()
        store.answerPermission("always")
      } else if (key.name === "n") {
        key.preventDefault()
        store.answerPermission("deny")
      } else if (key.name === "escape") {
        key.preventDefault()
        // Esc during a permission prompt stops the turn, not just this one
        // prompt — otherwise a model that keeps calling tools can outlast esc.
        store.answerPermission("deny")
        controller?.abort()
        store.showToast("permission denied · stopped", "info")
      }
      return
    }

    const pendingQuestion = store.question()
    if (pendingQuestion) {
      if (store.questionEditing()) {
        if (key.name === "escape") {
          key.preventDefault()
          store.setQuestionEditing(false)
        }
        // Let the inline textarea handle enter/typing and keep swallowing app shortcuts.
        return
      }
      if (key.name === "up") {
        key.preventDefault()
        store.moveQuestionIndex(-1)
      } else if (key.name === "down") {
        key.preventDefault()
        store.moveQuestionIndex(1)
      } else if (key.name === "return" || key.name === "enter") {
        key.preventDefault()
        store.selectQuestionRow(store.questionIndex())
      } else if (key.name === "s" && pendingQuestion.multiSelect) {
        key.preventDefault()
        store.submitMultiQuestion()
      } else if (key.name === "escape") {
        key.preventDefault()
        // Dismissing a question stops the turn: the model shouldn't keep going
        // (and re-asking) after the user has waved it off.
        store.answerQuestion({ kind: "dismissed" })
        controller?.abort()
        store.showToast("question dismissed · stopped", "info")
      } else if (
        !key.ctrl &&
        !key.meta &&
        (key.name?.length ?? 0) === 1 &&
        store.questionIndex() === pendingQuestion.options.length
      ) {
        // Typing on the custom row jumps straight into the inline editor with the char preserved.
        key.preventDefault()
        store.setQuestionCustomText(store.questionCustomText() + key.name)
        store.setQuestionEditing(true)
      } else if (/^[1-9]$/.test(key.name ?? "")) {
        const row = Number(key.name) - 1
        if (row < pendingQuestion.options.length) {
          key.preventDefault()
          store.selectQuestionRow(row)
        }
      }
      return
    }

    const nav = store.findNav()
    if (nav && !key.ctrl && !key.meta) {
      if (key.name === "escape") {
        key.preventDefault()
        store.clearFindNav()
        scrollTranscriptToBottom()
      } else if (key.name === "n") {
        key.preventDefault()
        stepFindNav(1)
      } else if (key.name === "p") {
        key.preventDefault()
        stepFindNav(-1)
      } else {
        store.clearFindNav()
      }
      return
    }

    // Transcript scrolling (the scrollbox itself isn't focused).
    if (phase() === "ready") {
      if (key.name === "pageup") {
        key.preventDefault()
        scrollTranscriptPage(-1)
        return
      }
      if (key.name === "pagedown") {
        key.preventDefault()
        scrollTranscriptPage(1)
        return
      }
      if (key.name === "home") {
        key.preventDefault()
        scrollTranscriptToTop()
        return
      }
      if (key.name === "end") {
        key.preventDefault()
        scrollTranscriptToBottom()
        return
      }
      if (key.name === "up" && key.shift) {
        key.preventDefault()
        scrollTranscriptBy(-3)
        return
      }
      if (key.name === "down" && key.shift) {
        key.preventDefault()
        scrollTranscriptBy(3)
        return
      }
    }

    // Menu keys apply to the chat prompt, not the model picker, and stay
    // live while busy (menus must be usable mid-turn); history recall and
    // the tab mode-toggle remain idle-only.
    if (phase() === "ready") {
      const mention = mentionMatches(store.inputValue(), workspace)
      if (mention) {
        if (key.name === "up") {
          key.preventDefault()
          store.setMentionIndex(Math.max(0, store.mentionIndex() - 1))
          return
        }
        if (key.name === "down") {
          key.preventDefault()
          store.setMentionIndex(Math.min(mention.files.length - 1, store.mentionIndex() + 1))
          return
        }
        if (key.name === "tab") {
          key.preventDefault()
          const chosen = mention.files[Math.min(store.mentionIndex(), mention.files.length - 1)]
          inputHandle?.setText(applyMention(store.inputValue(), mention, chosen))
          store.setMentionIndex(0)
          return
        }
      }
      const matches = menuMatches()
      if (matches.length > 0) {
        if (key.name === "up") {
          key.preventDefault()
          store.setMenuIndex(Math.max(0, store.menuIndex() - 1))
          return
        }
        if (key.name === "down") {
          key.preventDefault()
          store.setMenuIndex(Math.min(matches.length - 1, store.menuIndex() + 1))
          return
        }
        if (key.name === "tab") {
          key.preventDefault()
          const chosen = matches[Math.min(store.menuIndex(), matches.length - 1)]
          inputHandle?.setText(`/${chosen.name} `)
          store.setMenuIndex(0)
          return
        }
      }
      // Tab switches plan/build mode (unless the command menu is open above).
      if (key.name === "tab" && !busy()) {
        key.preventDefault()
        const next = store.mode() === "plan" ? "build" : "plan"
        store.setMode(next)
        store.showToast(`mode: ${next}`, "info")
        return
      }
      if (!busy() && ((key.name === "up" && (navigating || store.inputValue() === "")) || (key.name === "down" && navigating))) {
        key.preventDefault()
        recall(key.name === "up" ? -1 : 1)
        return
      }
    }
  })

  const chooseModel = (model: ModelInfo) => {
    activeCloud = undefined
    store.setProvider("omlx")
    applyModel(model)
    setPhase("ready")
  }

  const switchTo = (choice: SwitchChoice) => {
    if (choice.kind === "add") {
      store.setSwitchingModel(false)
      openCloudForm("switch")
      return
    }
    if (choice.kind === "cloud") applyCloudModel(choice.model)
    else applyLocalModel(choice.model)
    store.setSwitchingModel(false)
  }

  return (
    <box width="100%" height="100%" backgroundColor={getTheme().background}>
      <Show
        when={phase() === "ready"}
        fallback={
          <Startup
            phase={phase()}
            message={loadError()}
            models={store.models()}
            cloudModels={cloudModels()}
            onSelect={chooseModel}
            onSelectCloud={chooseCloudModel}
            onSelectProvider={chooseProvider}
            onAddCloud={() => openCloudForm("cloud-pick")}
            onSaveCloud={saveCloudModel}
            onCancelCloud={() => {
              if (cloudFormBack === "switch") {
                // Mid-session: return to the switch-model picker, not startup.
                store.setSwitchingModel(true)
                return
              }
              setPhase(cloudFormBack)
            }}
            baseURL={config.baseURL}
          />
        }
      >
      <>
        <ChatView
          onSubmit={submit}
          inputHeight={config.inputHeight}
          onReady={(handle) => (inputHandle = handle)}
          onContentChange={onContentChange}
        />
        {/* Panels float over the live chat (which stays mounted underneath
            and keeps streaming) instead of replacing it. */}
        <Show
          when={
            store.switchingModel() ||
            store.palette() ||
            store.sessionsPanel() ||
            store.mcpPanel() ||
            store.skillPanel() ||
            store.themePanel() ||
            store.changesPanel()
          }
        >
          <box position="absolute" top={0} left={0} width="100%" height="100%">
      <Show
        when={store.switchingModel()}
        fallback={
          <Show
            when={store.palette()}
            fallback={
              <Show
                when={store.sessionsPanel()}
                fallback={
                  <Show
                    when={store.mcpPanel()}
                fallback={
                  <Show
                    when={store.skillPanel()}
                    fallback={
                      <Show
                        when={store.themePanel()}
                        fallback={
                          <Show
                            when={store.changesPanel()}
                            fallback={<></>}
                          >
                            <ChangesPanel />
                          </Show>
                        }
                      >
                        <ThemePanel />
                      </Show>
                    }
                  >
                    <SkillsPanel skills={store.skillList()} />
                  </Show>
                }
              >
                <McpPanel servers={store.mcpServers()} />
              </Show>
                }
              >
                <SessionsPanel />
              </Show>
            }
          >
            <CommandPalette
              actions={visiblePaletteActions()}
              query={store.paletteQuery()}
              onPick={(index) => visiblePaletteActions()[index]?.run()}
            />
          </Show>
        }
      >
        <SwitchModel
          baseURL={config.baseURL}
          apiKey={resolveApiKey()}
          cloudModels={cloudModels()}
          currentCloud={activeCloud}
          onSelect={switchTo}
        />
      </Show>
          </box>
        </Show>
      </>
      </Show>
    </box>
  )
}

export function Startup(props: {
  phase: Phase
  message: string
  models: ModelInfo[]
  cloudModels: CloudModel[]
  onSelect: (model: ModelInfo) => void
  onSelectCloud: (model: CloudModel) => void
  onSelectProvider: (choice: "local" | "cloud") => void
  onAddCloud: () => void
  onSaveCloud: (entry: CloudModelConfig, apiKey: string) => void
  onCancelCloud: () => void
  baseURL?: string
}) {
  // Size the rain's clear rectangle to the centred content so it can't overlap
  // the logo or the model list as the list grows.
  const logo = loadLogo()
  const logoWidth = Math.max(0, ...logo.map((row) => row.reduce((sum, span) => sum + span.text.length, 0)))
  const contentRows = () => {
    if (props.phase === "provider") return logo.length + 16
    if (props.phase === "cloud-form") return logo.length + 20
    if (props.phase === "cloud-pick") return startupContentRows(props.cloudModels.length + 1, logo.length, true)
    return startupContentRows(props.models.length, logo.length, props.phase === "pick")
  }
  const contentCols = () => startupContentCols(logoWidth)
  return (
    <box width="100%" height="100%">
      <StartupBackground clearRows={contentRows()} clearCols={contentCols()} />
      <box
        position="absolute"
        top={0}
        left={0}
        width="100%"
        height="100%"
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
      >
        <box
          flexDirection="column"
          alignItems="center"
          paddingLeft={3}
          paddingRight={3}
          paddingTop={1}
          paddingBottom={1}
        >
          <AsciiLogo />
          <text fg={getTheme().dim}>private coding harness · local or cloud</text>
          <text fg={getTheme().accent}>{`v${VERSION}`}</text>
          <text fg={getTheme().text}>{""}</text>
          <Show when={props.phase === "provider"}>
            <ProviderPicker onSelect={props.onSelectProvider} />
          </Show>
          <Show when={props.phase === "pick"}>
            <ModelPicker models={props.models} onSelect={props.onSelect} />
          </Show>
          <Show when={props.phase === "cloud-pick"}>
            <CloudModelPicker
              models={props.cloudModels}
              onSelect={props.onSelectCloud}
              onAdd={props.onAddCloud}
            />
          </Show>
          <Show when={props.phase === "cloud-form"}>
            <CloudSetup onSave={props.onSaveCloud} onCancel={props.onCancelCloud} />
          </Show>
          <Show when={props.phase === "loading"}>
            <text fg={getTheme().dim}>{`contacting oMLX at ${props.baseURL ?? "(unset)"}…`}</text>
          </Show>
          <Show when={props.phase === "error"}>
            <text fg={getTheme().bad}>{props.message}</text>
            <text fg={getTheme().dim}>{`tried ${props.baseURL ?? "(unset)"} · press r to retry`}</text>
          </Show>
          <text fg={getTheme().text}>{""}</text>
          <text fg={getTheme().dim}>{`workspace · ${store.workspace() || "?"}`}</text>
          <text fg={getTheme().dim}>ctrl+c to quit</text>
        </box>
      </box>
    </box>
  )
}
