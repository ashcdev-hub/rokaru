/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useRenderer, useTerminalDimensions } from "@opentui/solid"
import { CliRenderEvents, type ScrollBoxRenderable } from "@opentui/core"
import { getSemanticTheme, getTheme, sg } from "../theme"
import { wrapText } from "../wrapText"
import { toUnifiedDiff } from "../diff"
import { getSyntaxStyle, filetypeForPath } from "../syntaxStyle"
import { Spinner, ThinkingDots } from "./anim"
import { Previews } from "./Previews"
import { taskList } from "../tools/todo"
import { Pill, truncateLabel } from "./ui"
import {
  expandTools,
  findNav,
  messages,
  requestCommand,
  setInputPrefill,
  setPalette,
  sidebarCols,
  status,
  streamBuffer,
  thinkingVisible,
  updateToolPart,
  transcriptOptions,
  reduceMotion,
  toggleThinking,
  toggleToolExpanded,
  workspace,
} from "../store"
import type { Part, StreamKind, UIMessage, TodoItem } from "../store"
import { transcriptWindow } from "../transcriptWindow"
import { groupTurns } from "../turns"

type Tool = Extract<Part, { kind: "tool" }>

let transcriptBox: ScrollBoxRenderable | undefined

// Width of the transcript scrollbox, kept reactive so tool output can be wrapped
// to the column it actually renders in (rather than guessing from the terminal
// width minus a sidebar that may or may not be present).
const [transcriptWidth, setTranscriptWidth] = createSignal(0)

export function scrollTranscriptToMessage(index: number): number {
  const box = transcriptBox
  if (!box) return -1
  const message = messages()[index]
  if (!message) return -1
  // Messages may be nested inside a turn block, so resolve by id rather than by
  // child order, and sum computed tops up to the scrollbox (getComputedTop is
  // parent-relative for nested nodes).
  const target = box.findDescendantById(`msg-${message.id}`)
  if (!target) return -1
  let top = 0
  let current: any = target
  while (current && current !== box) {
    try {
      top += current.getLayoutNode().getComputedTop()
    } catch {
      return -1
    }
    current = current.parent
  }
  box.scrollTop = Math.max(0, top - 2)
  return box.scrollTop
}

export function scrollTranscriptToBottom(): void {
  const box = transcriptBox
  if (!box) return
  box.scrollTop = Math.max(0, box.scrollHeight)
}

// Keyboard scrolling for the transcript (mouse wheel otherwise).
export function scrollTranscriptBy(lines: number): void {
  transcriptBox?.scrollBy(lines, "absolute")
}

export function scrollTranscriptPage(direction: number): void {
  transcriptBox?.scrollBy(direction * 0.9, "viewport")
}

export function scrollTranscriptToTop(): void {
  if (transcriptBox) transcriptBox.scrollTop = 0
}

function formatDuration(ms: number): string {
  if (ms >= 60000) return `${Math.floor(ms / 60000)}m ${Math.floor(ms / 1000) % 60}s`
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`
}

// Don't toggle expandable rows when the user is dragging a text selection.
function selectionActive(renderer: ReturnType<typeof useRenderer>): boolean {
  try {
    const selected = renderer.getSelection()?.getSelectedText()
    return Boolean(selected && selected.length > 0)
  } catch {
    return false
  }
}

function parseArgs(raw: string): any {
  try {
    return JSON.parse(raw) ?? {}
  } catch {
    return {}
  }
}

// Icon + colour by tool category, so panels are scannable at a glance.
function toolHeader(name: string, argsRaw: string): { lead: string; text: string; colour: string } {
  const args = parseArgs(argsRaw)
  if (name.startsWith("mcp__")) return { lead: "⚙", text: name.replace(/^mcp__/, "").replace("__", " · "), colour: getTheme().meter }
  switch (name) {
    case "read_file":
      return { lead: "→", text: `Read ${args.path ?? ""}`, colour: getTheme().blue }
    case "list_dir":
      return { lead: "→", text: `List ${args.path ?? "."}`, colour: getTheme().blue }
    case "glob":
      return { lead: "→", text: `Glob ${args.pattern ?? ""}`, colour: getTheme().blue }
    case "grep":
      return { lead: "→", text: `Grep ${args.pattern ?? ""}`, colour: getTheme().blue }
    case "view_image":
      return { lead: "▣", text: `View ${args.path ?? ""}`, colour: getTheme().meter }
    case "write_file":
      return { lead: "✎", text: `Write ${args.path ?? ""}`, colour: getTheme().accent }
    case "edit_file":
      return { lead: "✎", text: `Edit ${args.path ?? ""}`, colour: getTheme().accent }
    case "bash":
      return { lead: "$", text: args.command ?? argsRaw, colour: getTheme().good }
    case "web_search":
      return { lead: "⌕", text: `Search ${args.query ?? ""}`, colour: getTheme().meter }
    case "web_fetch":
      return { lead: "⌕", text: `Fetch ${args.url ?? ""}`, colour: getTheme().meter }
    case "question":
      return { lead: "?", text: args.question ?? "Question", colour: getTheme().accent }
    default:
      return { lead: "⚙", text: name, colour: getTheme().tool }
  }
}

function AssistantText(props: { text: string; streaming: boolean }) {
  const sem = () => getSemanticTheme()
  const syntaxStyle = createMemo(() => getSyntaxStyle())
  return (
    <Show
      when={!props.streaming}
      fallback={<text fg={sem().markdown.text}>{props.text}</text>}
    >
      <markdown
        syntaxStyle={syntaxStyle()}
        content={props.text}
        fg={sem().markdown.text}
        conceal={true}
        concealCode={false}
        streaming={false}
        internalBlockMode="top-level"
        tableOptions={{ style: "columns", borders: false }}
      />
    </Show>
  )
}

// Keep errors, interactive calls and visual results outside folded runs.
const GROUPABLE_TOOLS = new Set([
  "read_file",
  "list_dir",
  "glob",
  "grep",
  "view_image",
  "web_search",
  "web_fetch",
])

function category(part: Tool) {
  if (part.status === "error" || part.status === "denied" || part.previews?.length) return
  if (GROUPABLE_TOOLS.has(part.name)) return "explore"
  if (part.name.startsWith("mcp__")) return part.name.split("__")[1]
  if (["edit_file", "write_file", "bash"].includes(part.name)) return part.name
}

function summary(parts: Tool[]) {
  const n = parts.length
  const kind = category(parts[0])
  const active = parts.some(p => p.status !== "ok")
  if (kind === "bash") return `${active ? "Running" : "Ran"} ${n} shell command${n === 1 ? "" : "s"}`
  if (kind === "explore") {
    const counts = new Map<string, number>()
    for (const p of parts) {
      const noun = p.name === "list_dir" ? "directory" : ["grep", "glob", "web_search"].includes(p.name) ? "search" : p.name === "web_fetch" ? "page" : "file"
      counts.set(noun, (counts.get(noun) ?? 0) + 1)
    }
    return `${active ? "Exploring" : "Explored"} ` + [...counts].map(([k, v]) => `${v} ${v === 1 ? k : k === "directory" ? "directories" : k === "search" ? "searches" : k + "s"}`).join(", ")
  }
  if (parts[0].name.startsWith("mcp__")) return `${active ? "Using" : "Used"} ${kind} ${n} times`
  return `${active ? "Updating" : kind === "write_file" ? "Wrote" : "Edited"} ${n} files`
}

function changes(parts: Tool[]) {
  let added = 0, removed = 0
  for (const part of parts) for (const line of part.diff ?? []) {
    if (line.kind === "add") added++
    if (line.kind === "del") removed++
  }
  return added || removed ? ` +${added} −${removed}` : ""
}

type RenderItem = { kind: "part"; part: Part } | { kind: "group"; parts: Extract<Part, { kind: "tool" }>[] }

function groupParts(parts: Part[]): RenderItem[] {
  const items: RenderItem[] = []
  let run: Extract<Part, { kind: "tool" }>[] = []
  const flush = () => {
    if (run.length === 0) return
    if (run.length === 1) items.push({ kind: "part", part: run[0] })
    else items.push({ kind: "group", parts: run })
    run = []
  }
  for (const part of parts) {
    if (part.kind === "tool" && transcriptOptions().groupOperations !== false && category(part)) {
      if (run.length && category(run[0]) !== category(part)) flush()
      run.push(part)
    } else {
      flush()
      items.push({ kind: "part", part })
    }
  }
  flush()
  return items
}

// Renders text with occurrences of the active /find query highlighted.
function HighlightText(props: { text: string; fg: string; italic?: boolean }) {
  const query = () => findNav()?.query?.trim() ?? ""
  const pieces = () => {
    const q = query()
    if (q.length === 0) return [{ text: props.text, hit: false }]
    const haystack = props.text.toLowerCase()
    const needle = q.toLowerCase()
    const out: { text: string; hit: boolean }[] = []
    let from = 0
    while (from < props.text.length) {
      const at = haystack.indexOf(needle, from)
      if (at === -1) {
        out.push({ text: props.text.slice(from), hit: false })
        break
      }
      if (at > from) out.push({ text: props.text.slice(from, at), hit: false })
      out.push({ text: props.text.slice(at, at + q.length), hit: true })
      from = at + q.length
    }
    return out
  }
  return (
    <text fg={props.fg}>
      <Show when={props.italic} fallback={
        <For each={pieces()}>
          {(piece) => <span {...sg(piece.hit ? getTheme().background : props.fg, piece.hit ? getTheme().warn : "transparent")}>{piece.hit ? <b>{piece.text}</b> : piece.text}</span>}
        </For>
      }>
        <i>
          <For each={pieces()}>
            {(piece) => <span {...sg(piece.hit ? getTheme().background : props.fg, piece.hit ? getTheme().warn : "transparent")}>{piece.hit ? <b>{piece.text}</b> : piece.text}</span>}
          </For>
        </i>
      </Show>
    </text>
  )
}

function Elapsed(props: { since?: number }) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  return <text fg={getSemanticTheme().faint}>{props.since ? ` ${formatDuration(Math.max(0, now() - props.since))}` : ""}</text>
}

function StreamingCursor() {
  const [on, setOn] = createSignal(true)
  onMount(() => {
    if (reduceMotion()) return
    const id = setInterval(() => setOn((v) => !v), 480)
    onCleanup(() => clearInterval(id))
  })
  return <text fg={getSemanticTheme().muted}>{on() ? "▌" : " "}</text>
}

function toolSuffix(part: Extract<Part, { kind: "tool" }>): string {
  const bits: string[] = []
  if (part.status === "error") bits.push("failed")
  else if (part.status === "denied") bits.push("denied")
  if (transcriptOptions().showOperationDuration !== false && part.durationMs !== undefined && part.status !== "denied" && part.status !== "running") {
    bits.push(formatDuration(part.durationMs))
  }
  if (part.status === "running") bits.push("ctrl+x cancel")
  return bits.length > 0 ? `  ${bits.join(" · ")}` : ""
}

// The question header already restates the question, so the stored `Q: …`
// result line would duplicate it; show just the answer in the transcript.
function toolResult(part: Extract<Part, { kind: "tool" }>): string {
  if (part.name === "question" && part.result.startsWith("Q: ")) {
    const newline = part.result.indexOf("\n")
    if (newline >= 0) return part.result.slice(newline + 1).trimStart()
  }
  return part.result
}

function BlockTool(props: { part: Extract<Part, { kind: "tool" }>; tight?: boolean }) {
  const part = props.part
  const sem = () => getSemanticTheme()
  const dims = useTerminalDimensions()
  const syntaxStyle = createMemo(() => getSyntaxStyle())
  const header = () => toolHeader(part.name, part.args)
  const path = () => parseArgs(part.args).path as string | undefined
  const unified = () => toUnifiedDiff(part.diff ?? [], path(), path())
  const width = () => dims()?.width ?? 80
  return (
    <box
      flexDirection="column"
      backgroundColor={sem().raised}
      marginTop={props.tight ? 0 : 1}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row">
        <text fg={sem().text}>{header().text}</text>
        <text fg={sem().faint}>{toolSuffix(part)}</text>
      </box>
      <diff
        syntaxStyle={syntaxStyle()}
        diff={unified()}
        filetype={filetypeForPath(path())}
        view={width() > 120 ? "split" : "unified"}
        wrapMode="word"
        showLineNumbers={true}
        addedBg={sem().diff.addedBg}
        removedBg={sem().diff.removedBg}
        contextBg={sem().diff.contextBg}
        lineNumberFg={sem().diff.lineNumber}
        addedLineNumberBg={sem().diff.addedLineNumberBg}
        removedLineNumberBg={sem().diff.removedLineNumberBg}
        addedSignColor={sem().diff.added}
        removedSignColor={sem().diff.removed}
        selectionBg={sem().selectionBg}
        selectionFg={sem().selectionFg}
      />
    </box>
  )
}

function InlineTool(props: {
  message: UIMessage
  part: Extract<Part, { kind: "tool" }>
  tight?: boolean
  grouped?: boolean
}) {
  const part = props.part
  const sem = () => getSemanticTheme()
  const dims = useTerminalDimensions()
  const renderer = useRenderer()
  const [hovered, setHovered] = createSignal(false)
  const header = () => toolHeader(part.name, part.args)
  const expanded = () => Boolean(part.expanded || expandTools() || findNav())
  const result = () => toolResult(part)
  const failed = part.status === "error" || part.status === "denied"
  // The visible text is wrapped to the panel width first: very long lines can
  // otherwise be under-measured by the renderer and overlap the next element.
  // Horizontal chrome inside the scrollbox: scroll padding + message padding +
  // body indent, with a small safety margin so the renderer never has to
  // re-wrap (which is the path that under-measures long lines).
  const resultWidth = () => {
    const boxWidth = transcriptWidth()
    const base = boxWidth > 0 ? boxWidth : (dims()?.width ?? 80) - sidebarCols()
    return Math.max(20, base - 6)
  }
  const bodyVisible = () => result().length && (expanded() || (failed && transcriptOptions().autoExpandErrors !== false) || part.name === "question")
  const visibleResult = () => wrapText(failed && !expanded() ? result().slice(0, 300) : result(), resultWidth())
  const title = () => {
    if (expanded()) return String(header().text)
    const label = part.name === "bash" && !failed && !props.grouped ? summary([part]) : String(header().text)
    return truncateLabel(label.replace(/\s+/g, " ") + changes([part]), Math.max(12, resultWidth() - toolSuffix(part).length - 5))
  }
  const toggle = () => {
    if (selectionActive(renderer)) return
    toggleToolExpanded(props.message.id, part.id)
  }
  const headerFg = () =>
    part.status === "error" ? sem().error : hovered() ? sem().text : sem().muted
  const bodyFg = () =>
    part.status === "error" ? sem().error : part.status === "denied" ? sem().warning : sem().muted

  return (
    <box
      flexDirection="column"
      marginTop={0}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
    >
      <box flexDirection="row" onMouseDown={toggle}>
        <Show when={props.grouped}>
          <text fg={sem().faint}>{"↳ "}</text>
        </Show>
        <Show
          when={part.status === "running"}
          fallback={
            <text
              fg={
                part.status === "error"
                  ? sem().error
                  : part.status === "denied"
                    ? sem().warning
                    : sem().muted
              }
            >
              {`${failed ? "✗" : expanded() ? "▾" : "▸"} `}
            </text>
          }
        >
          <Spinner fg={sem().muted} />
          <text fg={sem().muted}>{" "}</text>
        </Show>
        <text fg={headerFg()} flexShrink={1}>{title()}</text>
        <Show when={part.status === "running"}><Elapsed since={part.runningSince} /></Show>
        <text fg={sem().faint}>{toolSuffix(part)}</text>
      </box>
      <Show when={expanded() && part.diff?.length}><BlockTool part={part} tight /></Show>
      <Show when={bodyVisible()}>
        <box flexDirection="column" paddingLeft={2}>
          <HighlightText text={visibleResult()} fg={bodyFg()} />
        </box>
      </Show>
      <Show when={transcriptOptions().inlineImages !== "off" && part.previews?.length && (expanded() || part.name !== "view_image" || parseArgs(part.args).previewOnly || /render|screen.?shot|generated/i.test(part.args))}>
        <Previews urls={part.previews!} paths={part.name === "view_image" ? [parseArgs(part.args).path, parseArgs(part.args).compareWith] : undefined} />
      </Show>
    </box>
  )
}

function ToolView(props: {
  message: UIMessage
  part: Extract<Part, { kind: "tool" }>
  tight?: boolean
  grouped?: boolean
}) {
  const part = props.part
  if (part.name === "todo_write" && part.status === "ok") return (
    <Show when={expandTools() || findNav()}><InlineTool message={props.message} part={part} /></Show>
  )
  return <InlineTool message={props.message} part={part} grouped={props.grouped} />
}

function Meters(props: { tasks: TodoItem[] }) {
  return <box flexDirection="row" flexWrap="wrap">
    <For each={props.tasks}>{task => {
      const active = task.status === "in_progress"
      const error = task.status === "failed" || task.status === "blocked"
      const filled = task.status === "completed" ? 6 : task.total ? Math.floor(6 * (task.done ?? 0) / task.total) : 0
      const marker = error ? `${task.status} · ` : active && !task.total ? "● " : ""
      return <text marginRight={2}>
        <span {...sg(error ? getSemanticTheme().error : getTheme().meter)}>{marker + truncateLabel(task.content, Math.max(8, Math.min(24, transcriptWidth() - 22))) + " "}</span>
        <span {...sg(getTheme().meter)}>{"█".repeat(filled)}</span>
        <span {...sg(getTheme().track)}>{"█".repeat(6 - filled)}</span>
      </text>
    }}</For>
  </box>
}

function ToolGroupView(props: { message: UIMessage; parts: Extract<Part, { kind: "tool" }>[] }) {
  const first = () => props.parts[0]
  const sem = () => getSemanticTheme()
  const renderer = useRenderer()
  const expanded = () => Boolean(first().groupExpanded || expandTools() || findNav())
  const running = () => props.parts.some((part) => part.status === "running")
  const toggle = () => {
    if (selectionActive(renderer)) return
    updateToolPart(props.message.id, first().id, { groupExpanded: !first().groupExpanded })
  }
  return (
    <box flexDirection="column">
      <box flexDirection="row" onMouseDown={toggle}>
        <Show
          when={running()}
          fallback={
            <text fg={sem().muted}>{expanded() ? "▾ " : "▸ "}</text>
          }
        >
          <Spinner fg={sem().muted} />
          <text fg={sem().muted}>{" "}</text>
        </Show>
        <text fg={sem().muted}>{summary(props.parts) + changes(props.parts)}</text>
        <Show when={running()}><Elapsed since={props.parts.find(p => p.status === "running")?.runningSince} /></Show>
      </box>
      <Show when={expanded()}>
        <box flexDirection="column">
          <For each={props.parts}>
            {(part) => <ToolView message={props.message} part={part} tight grouped />}
          </For>
        </box>
      </Show>
    </box>
  )
}

function ThoughtView(props: { message: UIMessage; text: string }) {
  const sem = () => getSemanticTheme()
  const renderer = useRenderer()
  const expanded = () => thinkingVisible(props.message)
  const label = () => {
    const ms = props.message.thinkingMs
    const tool = props.message.parts.find((p): p is Tool => p.kind === "tool")
    const subject = tool && ({ bash: "shell commands", explore: "project files", edit_file: "file edits", write_file: "file changes" }[category(tool) ?? ""] ?? (tool.name === "todo_write" ? "the task plan" : undefined))
    const topic = subject ? ` about ${subject}` : ""
    return ms !== undefined ? `Thought${topic} for ${ms.toFixed(1)}s` : props.message.elapsedMs !== undefined ? `Thought${topic}` : "Thinking…"
  }
  const toggle = () => {
    if (selectionActive(renderer)) return
    toggleThinking(props.message.id)
  }
  return (
    <box flexDirection="column" onMouseDown={toggle}>
      <box flexDirection="row">
      <text fg={sem().muted}>
        <i>{`${expanded() ? "▾" : "▸"} ${label()}`}</i>
      </text>
      <Show when={label() === "Thinking…" && status() === "thinking"}><Elapsed since={props.message.startedAt} /></Show>
      </box>
      <Show when={expanded()}>
        <box paddingLeft={1}>
          <HighlightText text={props.text} fg={sem().faint} italic />
        </box>
      </Show>
    </box>
  )
}

function PartView(props: { message: UIMessage; part: Part; streaming: boolean }) {
  const part = props.part
  if (part.kind === "text") {
    return <AssistantText text={part.text} streaming={props.streaming} />
  }
  if (part.kind === "reasoning") {
    return <ThoughtView message={props.message} text={part.text} />
  }
  return <ToolView message={props.message} part={part} />
}

function StreamingPart(props: { message: UIMessage; kind: StreamKind; text: string }) {
  if (props.kind === "text") {
    return <AssistantText text={props.text} streaming={true} />
  }
  return <ThoughtView message={props.message} text={props.text} />
}

// Update the first plan in place across model rounds. Never bind older turns to live sidebar state.
function turnDetails(list: UIMessage[]) {
  const plans = new Map<string, TodoItem[]>()
  const footers = new Map<string, string>()
  for (const turn of groupTurns(list)) {
    const calls: Tool[] = []
    let anchor: string | undefined
    let latest: Tool | undefined
    let last: UIMessage | undefined
    let duration = 0
    for (const m of turn.messages) {
      if (m.role !== "assistant") continue
      last = m
      duration += m.elapsedMs ?? 0
      for (const part of m.parts) {
        if (part.kind !== "tool") continue
        duration += part.durationMs ?? 0
        if (part.name !== "todo_write") calls.push(part)
        else if (part.status === "ok") {
          anchor ??= m.id
          latest = part
        }
      }
    }
    if (anchor && latest) plans.set(anchor, taskList(parseArgs(latest.args).todos))
    if (last && calls.length > 1) {
      const failed = calls.filter(p => p.status === "error" || p.status === "denied").length
      const details = [`${calls.length} operations${changes(calls)}`]
      if (failed) details.push(`${failed} failed or denied`)
      if (duration) details.push(`${formatDuration(duration)} combined`)
      footers.set(last.id, details.join(" · "))
    }
  }
  return { plans, footers }
}

function MessageView(props: { message: UIMessage; streaming: boolean; tasks?: TodoItem[]; footer?: string }) {
  const items = createMemo(() => groupParts(props.message.parts))
  const sem = () => getSemanticTheme()
  const isUser = () => props.message.role === "user"
  return (
    <Show
      when={props.message.role !== "info"}
      fallback={
        <box flexDirection="column" marginBottom={1} paddingLeft={1}>
          <For each={props.message.parts}>
            {(part) => <HighlightText text={part.kind === "text" ? part.text : ""} fg={sem().muted} />}
          </For>
        </box>
      }
    >
      <box
        id={`msg-${props.message.id}`}
        flexDirection="column"
        marginBottom={isUser() || props.footer ? 1 : 0}
        border={isUser() ? ["left"] : false}
        borderStyle={isUser() ? "single" : undefined}
        borderColor={isUser() ? sem().accent : undefined}
        backgroundColor={isUser() ? sem().raised : undefined}
        paddingLeft={2}
        paddingRight={1}
      >
        <For each={items()}>
          {(item) =>
            item.kind === "group" ? (
              <ToolGroupView message={props.message} parts={item.parts} />
            ) : (
              <PartView message={props.message} part={item.part} streaming={props.streaming} />
            )
          }
        </For>
        <Show when={streamBuffer()?.messageId === props.message.id ? streamBuffer() : undefined}>
          {(buffer) => <StreamingPart message={props.message} kind={buffer().kind} text={buffer().text} />}
        </Show>
        <Show when={transcriptOptions().inlineImages !== "off" && props.message.previews?.length}>
          <Previews urls={props.message.previews!} labels={props.message.images} />
        </Show>
        <Show when={(transcriptOptions().inlineImages === "off" || !props.message.previews?.length) && props.message.images?.length}>
          <box flexDirection="row">
            <For each={props.message.images}>
              {(name) => (
                <Pill label={truncateLabel(name)} fg={getTheme().background} bg={getTheme().tool} />
              )}
            </For>
          </box>
        </Show>
        <Show when={transcriptOptions().inlineProgress !== false && props.tasks?.length}><Meters tasks={props.tasks!} /></Show>
        <Show when={props.streaming && status() !== "tool" && streamBuffer()?.kind !== "reasoning"}>
          <Show when={status() === "thinking"} fallback={<StreamingCursor />}>
            <ThinkingDots />
          </Show>
        </Show>
        <Show when={props.footer && !props.streaming}>
          <text fg={sem().faint}>{props.footer}</text>
        </Show>
      </box>
    </Show>
  )
}

function EmptyState() {
  const quick: { label: string; hint: string; run: () => void }[] = [
    { label: "commands", hint: "ctrl+p", run: () => setPalette(true) },
    { label: "themes", hint: "restyle", run: () => requestCommand("/themes") },
    { label: "compact", hint: "free context", run: () => requestCommand("/compact") },
    { label: "tune", hint: "model advice", run: () => requestCommand("/tune") },
    { label: "find", hint: "/find …", run: () => setInputPrefill("/find ") },
    { label: "files", hint: "@ path", run: () => setInputPrefill("@") },
  ]
  return (
    <box flexDirection="column" paddingLeft={2} paddingTop={1} alignItems="flex-start">
      <text fg={getTheme().blue}>
        <b>ready</b>
      </text>
      <text fg={getTheme().dim}>type a message and press enter</text>
      <text fg={getTheme().dim}>/ for commands · ctrl+p palette · tab plan/build</text>
      <box flexDirection="column" marginTop={1}>
        <text fg={getTheme().dim}>quick actions (click)</text>
        <For each={quick}>
          {(action) => (
            <text onMouseDown={action.run}>
              <span {...sg(getTheme().accent)}>{"▸ "}</span>
              <span {...sg(getTheme().text)}>{action.label}</span>
              <span {...sg(getTheme().dim)}>{`   ${action.hint}`}</span>
            </text>
          )}
        </For>
      </box>
      <text fg={getTheme().dim}>{`workspace · ${workspace() || "?"}`}</text>
    </box>
  )
}

// Only the most recent messages are mounted; the rest stay in the store and are
// available again during /find or after /compact. Keeps very long sessions
// smooth without re-rendering the whole transcript on every token.
const RENDER_WINDOW = 200

export function MessageList() {
  const renderer = useRenderer()
  const [away, setAway] = createSignal(false)
  const trackPosition = () => {
    const box = transcriptBox
    if (box) setAway(box.scrollHeight > box.scrollTop + box.viewport.height + 1)
  }
  renderer.on(CliRenderEvents.FRAME, trackPosition)
  onCleanup(() => {
    renderer.off(CliRenderEvents.FRAME, trackPosition)
    transcriptBox = undefined
  })
  const streamingId = () => {
    const list = messages()
    const last = list[list.length - 1]
    if (!last || last.role !== "assistant") return undefined
    const s = status()
    return s === "streaming" || s === "thinking" || s === "tool" ? last.id : undefined
  }

  const windowed = createMemo(() => transcriptWindow(messages(), RENDER_WINDOW, Boolean(findNav())))
  const details = createMemo(() => turnDetails(windowed().list))

  return (
    <>
    <scrollbox
      ref={(el: ScrollBoxRenderable) => {
        transcriptBox = el
        if (el) {
          setTranscriptWidth(el.width)
          el.onSizeChange = () => setTranscriptWidth(el.width)
        }
        // Hide the built-in scrollbar: keyboard scrolling and /find cover
        // navigation, and the transcript reads cleaner without it.
        const bar = (el as unknown as { verticalScrollBar?: { visible: boolean } }).verticalScrollBar
        if (bar) bar.visible = false
      }}
      flexGrow={1}
      stickyScroll={true}
      stickyStart="bottom"
      paddingLeft={1}
      paddingRight={1}
    >
      <Show when={messages().length === 0}>
        <EmptyState />
      </Show>
      <Show when={windowed().hidden > 0}>
        <text fg={getTheme().dim}>
          {`… ${windowed().hidden} earlier messages hidden (/find to search, /compact to trim)`}
        </text>
      </Show>
      <For each={windowed().list}>
        {(message) => <MessageView message={message} streaming={streamingId() === message.id}
          tasks={details().plans.get(message.id)} footer={details().footers.get(message.id)} />}
      </For>
    </scrollbox>
    <Show when={away() && !findNav()}>
      <text fg={getTheme().accent} onMouseDown={scrollTranscriptToBottom}> ↓ Jump to latest</text>
    </Show>
    </>
  )
}
