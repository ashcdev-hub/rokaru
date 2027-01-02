/** @jsxImportSource @opentui/solid */
import { For, Show, createEffect, createSignal, onCleanup, onMount, untrack } from "solid-js"
import { useTimeline } from "@opentui/solid"
import { getSemanticTheme, getTheme, sg } from "../theme"
import { contextPercent, gitBranch, mcpServers, metrics, model, modelLimit, modelLoading, modelStatus, omlxVersion, promptTokens, provider, reduceMotion, serverHealth, sessionPersist, sessionStartedAt, sessionTitle, todos } from "../store"
import { formatCompact, formatInt, formatRate, formatSeconds } from "../metrics"
import { contextColour } from "../gradient"
import { findModelStatus } from "../omlx"
import { VERSION } from "../version"

const BAR_WIDTH = 22
const TODO_BAR_WIDTH = 10

function formatSession(ms: number): string {
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return "just started"
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  return `${hours}h ${mins % 60}m`
}

function formatGB(bytes: number): string {
  if (bytes <= 0) return ""
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

function Panel(props: { title: string; children: any }) {
  return (
    <box flexDirection="column" flexShrink={0} marginBottom={1}>
      <text fg={getTheme().text}>{props.title}</text>
      {props.children}
    </box>
  )
}

function Field(props: { label: string; value: string; fg?: string }) {
  return (
    <text>
      <span {...sg(getTheme().dim)}>{props.label.padEnd(7)}</span>
      <span {...sg(props.fg ?? getTheme().good)}>{props.value}</span>
    </text>
  )
}

export function Sidebar(props: { width?: number }) {
  const sem = () => getSemanticTheme()

  const usageColour = () => {
    const pct = contextPercent()
    if (pct >= 90) return getTheme().bad
    if (pct >= 70) return getTheme().warn
    return getTheme().good
  }

  const ttftColour = () => {
    const t = metrics().ttft
    if (!t) return getTheme().dim
    return t <= 3 ? getTheme().good : t <= 8 ? getTheme().warn : getTheme().bad
  }

  const tpsColour = () => {
    const t = metrics().tps
    if (!t) return getTheme().dim
    return t >= 25 ? getTheme().good : t >= 12 ? getTheme().warn : getTheme().bad
  }

  // Animate the context bar fill smoothly towards the new value.
  const targetFill = () => {
    const limit = modelLimit() || 1
    return Math.min(1, Math.max(0, promptTokens() / limit))
  }
  const [shownFill, setShownFill] = createSignal(targetFill())
  const timeline = useTimeline()
  createEffect(() => {
    const target = targetFill()
    if (reduceMotion()) {
      setShownFill(target)
      return
    }
    timeline.add(
      { value: untrack(shownFill) },
      {
        value: target,
        duration: 400,
        ease: "outQuad",
        once: true,
        onUpdate: (anim: any) => setShownFill(anim.targets[0].value),
      },
    )
    if (!timeline.isPlaying) timeline.play()
  })

  const segments = () => {
    const total = Math.round(Math.min(1, shownFill()) * BAR_WIDTH)
    const prompt = promptTokens()
    const cachedFrac = prompt > 0 ? Math.min(1, metrics().cachedTokens / prompt) : 0
    const cachedN = Math.round(total * cachedFrac)
    return { cached: cachedN, fresh: Math.max(0, total - cachedN), rest: Math.max(0, BAR_WIDTH - total) }
  }

  const cacheHit = () => {
    const prompt = promptTokens()
    if (prompt <= 0) return 0
    return Math.round((metrics().cachedTokens / prompt) * 100)
  }

  const contextLine = () => {
    const limit = modelLimit()
    const limitText = limit > 0 ? formatCompact(limit) : "--"
    return `${formatCompact(promptTokens())} / ${limitText}`
  }

  // Refresh the session timer periodically (the sidebar is otherwise reactive
  // only to activity).
  const [_tick, setTick] = createSignal(0)
  onMount(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000)
    onCleanup(() => clearInterval(id))
  })
  const sessionAge = () => {
    _tick()
    const start = sessionStartedAt()
    return start > 0 ? formatSession(Date.now() - start) : ""
  }

  const todoProgress = () => {
    const list = todos()
    const done = list.filter((todo) => todo.status === "completed").length
    const total = list.length
    const filled = total > 0 ? Math.round((done / total) * TODO_BAR_WIDTH) : 0
    return { done, total, filled }
  }

  // Model residency from GET /v1/models/status (+ local warm-up state).
  const modelLine = () => {
    if (provider() === "cloud") return model() || ""
    if (modelLoading()) return "loading…"
    const name = model()
    const entry = findModelStatus(modelStatus(), name)
    if (!entry) return name || ""
    const state = entry.loaded ? "ready" : entry.is_loading ? "loading…" : "idle"
    const size = formatGB(entry.actualSize)
    const bits = [state]
    if (size) bits.push(size)
    if (entry.pinned) bits.push("pinned")
    return bits.join(" · ")
  }

  return (
    <box
      width={props.width ?? 32}
      flexDirection="column"
      flexShrink={0}
      overflow="hidden"
      border={["left"]}
      borderStyle="single"
      borderColor={sem().border}
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
    >
      <text>
        <span {...sg(getTheme().accent)}>
          <b>rokaru</b>
        </span>
        <span {...sg(getTheme().dim)}>{` v${VERSION}`}</span>
      </text>
      <Show when={sessionTitle()}>
        <text fg={getTheme().dim}>{sessionTitle().slice(0, 28)}</text>
      </Show>
      <text fg={getTheme().dim}>{sessionPersist() ? "saved locally · /sessions" : "private session (RAM-only)"}</text>
      <Show when={provider() === "cloud"}>
        <text fg={getTheme().dim}>cloud · OpenAI-compatible</text>
      </Show>
      <Show when={provider() !== "cloud" ? omlxVersion() : undefined}>
        {(v) => <text fg={getTheme().dim}>{`oMLX v${v()}`}</text>}
      </Show>
      <Show when={sessionAge().length > 0}>
        <text fg={getTheme().dim}>{sessionAge()}</text>
      </Show>
      <Show when={gitBranch().length > 0}>
        <text fg={getTheme().dim}>{`⎇ ${gitBranch()}`}</text>
      </Show>
      <Show when={modelLine().length > 0}>
        <text
          fg={
            provider() === "cloud"
              ? getTheme().accent
              : findModelStatus(modelStatus(), model())?.loaded
                ? getTheme().good
                : getTheme().dim
          }
        >
          {modelLine()}
        </text>
      </Show>
      <Show when={provider() !== "cloud" && serverHealth()?.loading}>
        <text fg={sem().warning}>oMLX loading models…</text>
      </Show>

      <box flexDirection="column" marginTop={1}>
        <Panel title="Session Context">
          <text>
            <span {...sg(getTheme().blue)}>{"█".repeat(segments().cached)}</span>
            <span {...sg(contextColour(contextPercent(), getTheme().good, getTheme().warn, getTheme().bad))}>
              {"█".repeat(segments().fresh)}
            </span>
            <span {...sg(getTheme().track)}>{"░".repeat(segments().rest)}</span>
            <span {...sg(usageColour())}>{` ${Math.round(contextPercent())}%`}</span>
          </text>
          <text fg={getTheme().dim}>{contextLine()}</text>
          <Show when={cacheHit() > 0}>
            <text fg={getTheme().dim}>{`cache ${cacheHit()}%`}</text>
          </Show>
        </Panel>

        <Panel title="Model Speed">
          <Field label="TTFT" value={formatSeconds(metrics().ttft)} fg={ttftColour()} />
          <Field label="TPS" value={formatRate(metrics().tps)} fg={tpsColour()} />
          <Field label="OUT" value={metrics().outputTokens > 0 ? formatInt(metrics().outputTokens) : "--"} />
          <Field label="TIME" value={formatSeconds(metrics().elapsed)} fg={getTheme().dim} />
        </Panel>

        <Show when={mcpServers().length > 0}>
          <Panel title="MCP">
            <For each={mcpServers()}>
              {(server) => {
                const colour = () =>
                  server.status === "connected"
                    ? getTheme().good
                    : server.status === "error"
                      ? getTheme().bad
                      : server.status === "connecting"
                        ? getTheme().accent
                        : getTheme().dim
                const dot = () =>
                  server.status === "connected"
                    ? "●"
                    : server.status === "error"
                      ? "✗"
                      : server.status === "connecting"
                        ? "◌"
                        : "○"
                return (
                  <text>
                    <span {...sg(colour())}>{`${dot()} `}</span>
                    <span {...sg(getTheme().text)}>{server.name}</span>
                    <span {...sg(getTheme().dim)}>
                      {server.status === "connected" ? `  ${server.tools} tools` : server.status === "error" ? "  error" : ""}
                    </span>
                  </text>
                )
              }}
            </For>
          </Panel>
        </Show>

        <Show when={todos().length > 0}>
          <Panel title="Todo">
            <text>
              <span {...sg(getTheme().good)}>{"█".repeat(todoProgress().filled)}</span>
              <span {...sg(getTheme().track)}>{"░".repeat(TODO_BAR_WIDTH - todoProgress().filled)}</span>
              <span {...sg(getTheme().dim)}>{` ${todoProgress().done}/${todoProgress().total}`}</span>
            </text>
            <For each={todos()}>
              {(todo) => (
                <text
                  fg={
                    todo.status === "completed"
                      ? getTheme().dim
                      : todo.status === "in_progress"
                        ? getTheme().accent
                        : getTheme().text
                  }
                >
                  {`${todo.status === "completed" ? "[✓]" : todo.status === "in_progress" ? "[•]" : todo.status === "pending" ? "[ ]" : `[${todo.status}]`} ${todo.content}`}
                </text>
              )}
            </For>
          </Panel>
        </Show>
      </box>

      <box flexGrow={1} />
    </box>
  )
}
