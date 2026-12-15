/** @jsxImportSource @opentui/solid */
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { homedir } from "node:os"
import { getSemanticTheme } from "../theme"
import { formatInt, formatSeconds } from "../metrics"
import {
  activeTools,
  autoApprove,
  contextPercent,
  findNav,
  gitBranch,
  metrics,
  modelLimit,
  outputLimit,
  permission,
  prefill,
  question,
  reduceMotion,
  status,
  statusDetail,
  turnRound,
  turnStartedAt,
  workspace,
} from "../store"
import { Spinner } from "./anim"

function shorten(path: string): string {
  if (!path) return "~"
  const home = homedir()
  const out = path.startsWith(home) ? `~${path.slice(home.length)}` : path
  return out.length > 50 ? `…${out.slice(out.length - 49)}` : out
}

export function ProgressBar() {
  const sem = () => getSemanticTheme()
  const [tick, setTick] = createSignal(0)
  const dimensions = useTerminalDimensions()
  const termWidth = () => Math.max(20, dimensions()?.width ?? 80)

  const busy = () => {
    const s = status()
    return s === "thinking" || s === "streaming" || s === "tool" || s === "permission"
  }

  createEffect(() => {
    if (!busy() || reduceMotion()) return
    const id = setInterval(() => setTick((t) => t + 1), 1000)
    onCleanup(() => clearInterval(id))
  })

  // A single compact activity line: phase · round · tools · elapsed · rate.
  const activity = () => {
    tick()
    const bits: string[] = [statusDetail() || status()]
    if (turnRound() > 1) bits.push(`round ${turnRound()}`)
    if (activeTools() > 0) bits.push(`${activeTools()} tool${activeTools() === 1 ? "" : "s"}`)
    const start = turnStartedAt()
    if (start > 0) bits.push(formatSeconds((performance.now() - start) / 1000))
    const out = metrics().outputTokens
    if (out > 0) bits.push(`${formatInt(out)} tok`)
    const tps = metrics().tps
    if (tps > 0) bits.push(`${tps.toFixed(1)} t/s`)
    const remaining = outputLimit() - out
    if (tps > 0 && remaining > 0) bits.push(`~${formatSeconds(remaining / tps)} left`)
    return bits.join(" · ")
  }

  // Prefill progress (from oMLX return_progress) while the prompt is processed.
  const prefillText = () => {
    const p = prefill()
    if (!p || p.total <= 0) return ""
    const pct = Math.round((p.processed / p.total) * 100)
    const secs = p.timeMs / 1000
    const speed = secs > 0 ? p.processed / secs : 0
    const remaining = Math.max(0, p.total - p.processed)
    const bits = [`prefill ${pct}%`, `${formatInt(p.processed)}/${formatInt(p.total)} tok`]
    if (speed > 0) bits.push(`${speed.toFixed(0)} tok/s`)
    if (speed > 0 && remaining > 0) bits.push(`~${formatSeconds(remaining / speed)}`)
    if (p.cache > 0) bits.push(`cached ${formatInt(p.cache)}`)
    return bits.join(" · ")
  }

  const context = () => {
    if (modelLimit() > 0) return `${Math.round(contextPercent())}%`
    return "ctx --"
  }

  const right = () => {
    const width = termWidth()
    const parts: string[] = [context()]
    if (gitBranch().length > 0) parts.push(`⎇ ${gitBranch()}`)
    const nav = findNav()
    if (nav) parts.push(`find ${nav.at + 1}/${nav.hits.length}`)
    if (width >= 80 && !busy() && !waiting()) parts.push("ctrl+p")
    return parts.join(" · ")
  }

  const fitLeft = (text: string) => {
    const maxLeft = Math.max(10, termWidth() - right().length - 8)
    return text.length > maxLeft ? `${text.slice(0, maxLeft - 1)}…` : text
  }

  // While a question or permission is pending the model isn't working — it's
  // waiting on the user, so show that instead of the animated "thinking" bar.
  const waiting = () => {
    if (question()) return "waiting for your answer"
    if (permission()) return "waiting for your approval"
    return undefined
  }

  return (
    <box
      flexDirection="row"
      flexShrink={0}
      height={1}
      width="100%"
      backgroundColor={sem().raised}
      paddingLeft={1}
      paddingRight={1}
    >
      <Show
        when={waiting()}
        fallback={
          <Show
            when={busy()}
            fallback={<text fg={sem().muted}>{fitLeft(shorten(workspace()))}</text>}
          >
            <Spinner fg={sem().muted} />
            <text fg={sem().muted}>{` ${fitLeft(prefillText() || activity())}`}</text>
          </Show>
        }
      >
        <text fg={sem().warning}>{fitLeft(waiting() ?? "")}</text>
      </Show>
      <Show when={autoApprove()}>
        <text fg={sem().warning}>{" allow-all"}</text>
      </Show>
      <box flexGrow={1} />
      <text fg={sem().faint}>{right()}</text>
    </box>
  )
}
