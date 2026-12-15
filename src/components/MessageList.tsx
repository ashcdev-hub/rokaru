/** @jsxImportSource @opentui/solid */
import { For, Index, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useRenderer, useTerminalDimensions } from "@opentui/solid"
import type { ScrollBoxRenderable } from "@opentui/core"
import { getSemanticTheme, getTheme, sg } from "../theme"
import { wrapText } from "../wrapText"
import { toUnifiedDiff } from "../diff"
import { getSyntaxStyle, filetypeForPath } from "../syntaxStyle"
import { Spinner, ThinkingDots } from "./anim"
import { getTool } from "../tools"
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
  todos,
  toggleThinking,
  toggleToolExpanded,
  workspace,
} from "../store"
import type { Part, StreamKind, UIMessage } from "../store"
import { transcriptWindow } from "../transcriptWindow"
import { groupTurns } from "../turns"

const COLLAPSE_LINES = 10
// Tool results are frequently one enormous line (a JSON blob from an MCP log or
// list call). Line-count alone never collapses those, so also bound the visible
// character budget to roughly what ten wrapped rows can show.
const COLLAPSE_CHARS = 800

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

function collapse(text: string, max: number, expanded: boolean): string {
  if (expanded) return text
  const lines = text.split("\n")
  const lineClipped = lines.length > max
  let shown = lines.slice(0, max).join("\n")
  const charClipped = shown.length > COLLAPSE_CHARS
  if (charClipped) shown = shown.slice(0, COLLAPSE_CHARS)
  if (!lineClipped && !charClipped) return text
  const hiddenChars = Math.max(0, text.length - shown.length)
  const reason = lineClipped && !charClipped ? `${lines.length - max} more lines` : `${hiddenChars} more chars`
  return `${shown}… (${reason} · click to expand)`
}

function formatDuration(ms: number): string {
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
    return JSON.parse(raw)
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

// Read/search tools that can be collapsed into a single transcript row when
// they run back-to-back. Mutating tools, and the interactive ones (question,
// todo_write) are always shown on their own.
const GROUPABLE_TOOLS = new Set([
  "read_file",
  "list_dir",
  "glob",
  "grep",
  "view_image",
  "web_search",
  "web_fetch",
])

function isGroupableTool(part: Part): part is Extract<Part, { kind: "tool" }> {
  if (part.kind !== "tool") return false
  if (GROUPABLE_TOOLS.has(part.name)) return true
  if (part.name.startsWith("mcp__")) {
    const tool = getTool(part.name)
    return tool !== undefined && !tool.destructive
  }
  return false
}

type RenderItem = { kind: "part"; part: Part } | { kind: "group"; parts: Extract<Part, { kind: "tool" }>[] }

// Collapse consecutive read-only tool calls into one group so a turn that reads
// eight files doesn't render eight bordered panels.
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
    if (isGroupableTool(part)) {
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

function StreamingCursor() {
  const [on, setOn] = createSignal(true)
  onMount(() => {
    const id = setInterval(() => setOn((v) => !v), 480)
    onCleanup(() => clearInterval(id))
  })
  return <text fg={getSemanticTheme().muted}>{on() ? "▌" : " "}</text>
}

function toolSuffix(part: Extract<Part, { kind: "tool" }>): string {
  const bits: string[] = []
  if (part.status === "error") bits.push("failed")
  else if (part.status === "denied") bits.push("denied")
  if (part.durationMs !== undefined && part.status !== "denied" && part.status !== "running") {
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
  const expanded = () =>
    props.grouped ? Boolean(part.expanded) : Boolean(part.expanded) || expandTools()
  const result = () => toolResult(part)
  const showsLiveTail = () => part.status === "running" && Boolean(part.live)

  // While a tool is streaming its output (e.g. a long bash run), show the tail
  // so the newest lines are visible; otherwise only show the body when expanded.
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
  const bodyVisible = () => {
    if (result().length === 0) return false
    if (expanded()) return true
    return !props.grouped && showsLiveTail()
  }
  const visibleResult = () => {
    const text = result()
    let shown: string
    if (expanded()) {
      shown = collapse(text, COLLAPSE_LINES, true)
    } else if (!props.grouped && showsLiveTail()) {
      const lines = text.split("\n")
      shown = lines.length > COLLAPSE_LINES ? `…\n${lines.slice(-COLLAPSE_LINES).join("\n")}` : text
    } else {
      return ""
    }
    return wrapText(shown, resultWidth())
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
      marginTop={props.tight ? 0 : 1}
      onMouseDown={toggle}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
    >
      <box flexDirection="row">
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
              {`${part.status === "error" || part.status === "denied" ? "✗" : part.status === "ok" ? "✓" : "·"} `}
            </text>
          }
        >
          <Spinner fg={sem().muted} />
          <text fg={sem().muted}>{" "}</text>
        </Show>
        <text fg={headerFg()}>{header().text}</text>
        <text fg={sem().faint}>{toolSuffix(part)}</text>
      </box>
      <Show when={bodyVisible()}>
        <box flexDirection="column" paddingLeft={2}>
          <HighlightText text={visibleResult()} fg={bodyFg()} />
        </box>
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
  const sem = () => getSemanticTheme()

  if (part.name === "todo_write") {
    return (
      <box flexDirection="column" marginTop={1} paddingLeft={2}>
        <text fg={sem().muted}>{`todos (${todos().filter((t) => t.status === "completed").length}/${todos().length})`}</text>
        <For each={todos()}>
          {(todo) => (
            <text
              fg={
                todo.status === "completed"
                  ? sem().faint
                  : todo.status === "in_progress"
                    ? sem().text
                    : sem().muted
              }
            >
              {`${todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "›" : "○"} ${todo.content}`}
            </text>
          )}
        </For>
      </box>
    )
  }

  if ((part.diff?.length ?? 0) > 0) {
    return <BlockTool part={part} tight={props.tight} />
  }

  return <InlineTool message={props.message} part={part} tight={props.tight} grouped={props.grouped} />
}

function ToolGroupView(props: { message: UIMessage; parts: Extract<Part, { kind: "tool" }>[] }) {
  const first = () => props.parts[0]
  const sem = () => getSemanticTheme()
  const renderer = useRenderer()
  const expanded = () => Boolean(first().expanded)
  const running = () => props.parts.some((part) => part.status === "running")
  const errored = () => props.parts.some((part) => part.status === "error")
  const summary = () => {
    const labels = props.parts.map((part) => toolHeader(part.name, part.args).text)
    const shown = labels.slice(0, 3).join(" · ")
    return labels.length > 3 ? `${shown} +${labels.length - 3}` : shown
  }
  const toggle = () => {
    if (selectionActive(renderer)) return
    toggleToolExpanded(props.message.id, first().id)
  }
  return (
    <box flexDirection="column" marginTop={1}>
      <box flexDirection="row" onMouseDown={toggle}>
        <Show
          when={running()}
          fallback={
            <text fg={errored() ? sem().error : sem().muted}>{`${errored() ? "✗" : "✓"} `}</text>
          }
        >
          <Spinner fg={sem().muted} />
          <text fg={sem().muted}>{" "}</text>
        </Show>
        <text fg={sem().muted}>{`${props.parts.length} read-only calls`}</text>
        <text fg={sem().faint}>{`  ${summary()}`}</text>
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
    return ms !== undefined ? `Thought: ${ms.toFixed(1)}s` : "Thinking…"
  }
  const toggle = () => {
    if (selectionActive(renderer)) return
    toggleThinking(props.message.id)
  }
  return (
    <box flexDirection="column" marginTop={1} paddingLeft={0} onMouseDown={toggle}>
      <text fg={sem().muted}>
        <i>{`${expanded() ? "▾" : "▸"} ${label()}`}</i>
      </text>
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

function TurnMeta(props: { message: UIMessage }) {
  const label = () => {
    const at = props.message.startedAt
    const time = at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""
    const parts: string[] = []
    if (time) parts.push(time)
    if (props.message.elapsedMs !== undefined) parts.push(formatDuration(props.message.elapsedMs))
    if (props.message.tokens !== undefined && props.message.tokens > 0) parts.push(`${props.message.tokens} tok`)
    return parts.join(" · ")
  }
  return (
    <Show when={label().length > 0}>
      <text fg={getSemanticTheme().faint}>{label()}</text>
    </Show>
  )
}

function MessageView(props: { message: UIMessage; streaming: boolean }) {
  const items = createMemo(() => groupParts(props.message.parts))
  const sem = () => getSemanticTheme()
  const [hovered, setHovered] = createSignal(false)
  const isUser = () => props.message.role === "user"
  const userStamp = () => {
    const at = props.message.startedAt
    if (!at) return ""
    const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    return `You · ${time}`
  }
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
        marginBottom={1}
        border={isUser() ? ["left"] : false}
        borderStyle={isUser() ? "single" : undefined}
        borderColor={isUser() ? sem().accent : undefined}
        backgroundColor={isUser() && hovered() ? sem().raised : undefined}
        paddingLeft={2}
        paddingRight={1}
        paddingTop={isUser() ? 1 : 0}
        paddingBottom={isUser() ? 1 : 0}
        onMouseOver={() => setHovered(true)}
        onMouseOut={() => setHovered(false)}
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
        <Show when={props.message.images && props.message.images.length > 0}>
          <box flexDirection="row">
            <For each={props.message.images}>
              {(name) => (
                <Pill label={truncateLabel(name)} fg={getTheme().background} bg={getTheme().tool} />
              )}
            </For>
          </box>
        </Show>
        <Show when={props.streaming}>
          <Show when={status() === "thinking"} fallback={<StreamingCursor />}>
            <ThinkingDots />
          </Show>
        </Show>
        <Show when={isUser() && userStamp().length > 0}>
          <text fg={sem().faint}>{userStamp()}</text>
        </Show>
        <Show when={props.message.role === "assistant" && !props.streaming}>
          <TurnMeta message={props.message} />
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
  const streamingId = () => {
    const list = messages()
    const last = list[list.length - 1]
    if (!last || last.role !== "assistant") return undefined
    const s = status()
    return s === "streaming" || s === "thinking" || s === "tool" ? last.id : undefined
  }

  const windowed = createMemo(() => transcriptWindow(messages(), RENDER_WINDOW, Boolean(findNav())))
  const groups = createMemo(() => groupTurns(windowed().list))

  return (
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
      <For each={groups()}>
        {(group) => (
          <For each={group.messages}>
            {(message) => <MessageView message={message} streaming={streamingId() === message.id} />}
          </For>
        )}
      </For>
    </scrollbox>
  )
}
