/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js"
import { getSemanticTheme, getTheme, sg } from "../theme"
import { diffLines, toUnifiedDiff } from "../diff"
import { filetypeForPath, getSyntaxStyle } from "../syntaxStyle"
import { planReplace, REPLACE_MAX_FILES } from "../tools/replace"
import {
  PERMISSION_DECISIONS,
  networkEnabled,
  permissionChoice,
  workspace,
  type PermissionDecision,
  type PermissionRequest,
} from "../store"

const LABELS: Record<PermissionDecision, string> = {
  once: "allow once",
  always: "always allow (this session)",
  all: "allow all tools (this session)",
  deny: "deny",
}

const MAX_LINES = 12

function parseArgs(raw: string): any {
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

const SUMMARY_VERB: Record<string, string> = {
  read_file: "Read",
  list_dir: "List",
  glob: "Glob",
  grep: "Grep",
  view_image: "View",
  web_search: "Search",
  web_fetch: "Fetch",
  task: "Task",
}

function CommandPreview(props: { command: string }) {
  const lines = props.command.replace(/\s+$/, "").split("\n")
  const shown = lines.slice(0, MAX_LINES)
  return (
    <>
      <For each={shown}>{(line, i) => <text fg={getTheme().good}>{`${i() === 0 ? "$ " : "  "}${line}`}</text>}</For>
      <Show when={lines.length > shown.length}>
        <text fg={getTheme().dim}>{`… (${lines.length - shown.length} more lines)`}</text>
      </Show>
    </>
  )
}

function DiffPreview(props: { path?: string; lines: ReturnType<typeof diffLines> }) {
  const sem = () => getSemanticTheme()
  return (
    <diff
      syntaxStyle={getSyntaxStyle()}
      diff={toUnifiedDiff(props.lines, props.path, props.path)}
      filetype={filetypeForPath(props.path)}
      view="unified"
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
  )
}

function WritePreview(props: { path: string; content: string }) {
  const lines = props.content.split("\n")
  const shown = lines.slice(0, MAX_LINES)
  return (
    <>
      <text fg={getTheme().blue}>{`Write ${props.path}`}</text>
      <code
        syntaxStyle={getSyntaxStyle()}
        content={shown.join("\n")}
        filetype={filetypeForPath(props.path)}
        conceal={false}
        width="100%"
      />
      <Show when={lines.length > shown.length}>
        <text fg={getTheme().dim}>{`… (${lines.length - shown.length} more lines)`}</text>
      </Show>
    </>
  )
}

function EditPreview(props: { path: string; oldString: string; newString: string }) {
  const all = createMemo(() => diffLines(props.oldString, props.newString))
  return (
    <>
      <text fg={getTheme().blue}>{`Edit ${props.path}`}</text>
      <DiffPreview path={props.path} lines={all().slice(0, MAX_LINES)} />
      <Show when={all().length > MAX_LINES}>
        <text fg={getTheme().dim}>{`… (${all().length - MAX_LINES} more lines)`}</text>
      </Show>
    </>
  )
}

function Summary(props: { name: string; args: any; raw: string }) {
  const verb = SUMMARY_VERB[props.name]
  const detail = props.args.path ?? props.args.pattern ?? props.args.query ?? props.args.url ?? props.args.prompt ?? ""
  return <text fg={getTheme().text}>{verb ? `${verb} ${detail}` : props.raw.replace(/\s+/g, " ").slice(0, 160)}</text>
}

function ReplacePreview(props: { args: any }) {
  const plan = createMemo(() => {
    try {
      return planReplace(props.args, workspace())
    } catch {
      return undefined
    }
  })
  const files = () => plan()?.files ?? []
  return (
    <>
      <text fg={getTheme().blue}>
        {`Replace ${String(props.args.old_string ?? "").slice(0, 50)} → ${String(props.args.new_string ?? "").slice(0, 50)}`}
      </text>
      <text fg={getTheme().dim}>
        {`${files().length} file(s) · ${plan()?.total ?? 0} occurrence(s)${
          plan()?.tooMany ? ` · over the ${REPLACE_MAX_FILES}-file limit (will be refused)` : ""
        }`}
      </text>
      <Show when={files().length > 0}>
        <text fg={getTheme().dim}>{files()[0].path}</text>
        <DiffPreview
          path={files()[0].path}
          lines={diffLines(files()[0].before, files()[0].after).slice(0, MAX_LINES)}
        />
      </Show>
      <Show when={files().length > 1}>
        <text fg={getTheme().dim}>{`… and ${files().length - 1} more file(s)`}</text>
      </Show>
    </>
  )
}

function McpCallPreview(props: { args: any }) {
  const tool = String(props.args.tool ?? "")
  const text = JSON.stringify(props.args.arguments ?? {}, null, 2) ?? "{}"
  const lines = text.split("\n")
  const shown = lines.slice(0, MAX_LINES)
  return (
    <>
      <text fg={getTheme().meter}>{`MCP call  ${tool}`}</text>
      <code
        syntaxStyle={getSyntaxStyle()}
        content={shown.join("\n")}
        filetype="json"
        conceal={false}
        width="100%"
      />
      <Show when={lines.length > shown.length}>
        <text fg={getTheme().dim}>{`… (${lines.length - shown.length} more lines)`}</text>
      </Show>
    </>
  )
}

export function PermissionBody(props: { request: PermissionRequest }) {
  const sem = () => getSemanticTheme()
  const name = () => props.request.name
  const args = () => parseArgs(props.request.args)

  const labelFor = (decision: PermissionDecision): string => {
    if (decision !== "always") return LABELS[decision]
    if (name() === "bash") {
      const word = String(args().command ?? "").trim().split(/\s+/)[0]
      const suffix = networkEnabled() ? " (won’t apply while 🌐 net is on)" : ""
      if (word) return `always allow “${word} …”${suffix}`
    }
    return LABELS.always
  }

  return (
    <box flexDirection="column">
      <box flexDirection="column">
        <text fg={sem().warning}>
          <b>{name()}</b>
          <Show when={name() === "bash" && networkEnabled()}>
            <span> 🌐 network on — this command can reach the internet and will ask every time</span>
          </Show>
        </text>
        <box
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={getTheme().panelBorder}
          backgroundColor={getTheme().panelBg}
          marginTop={1}
          paddingLeft={1}
          paddingRight={1}
        >
          <Show
            when={name() === "bash"}
            fallback={
              <Show
                when={name() === "edit_file"}
                fallback={
                  <Show
                    when={name() === "write_file"}
                    fallback={
                      <Show
                        when={name() === "replace_in_files"}
                        fallback={
                          <Show
                            when={name() === "mcp_call"}
                            fallback={<Summary name={name()} args={args()} raw={props.request.args} />}
                          >
                            <McpCallPreview args={args()} />
                          </Show>
                        }
                      >
                        <ReplacePreview args={args()} />
                      </Show>
                    }
                  >
                    <WritePreview path={String(args().path ?? "")} content={String(args().content ?? "")} />
                  </Show>
                }
              >
                <EditPreview
                  path={String(args().path ?? "")}
                  oldString={String(args().old_string ?? "")}
                  newString={String(args().new_string ?? "")}
                />
              </Show>
            }
          >
            <CommandPreview command={String(args().command ?? props.request.args)} />
          </Show>
        </box>
        <text fg={sem().faint}>{""}</text>
        <For each={PERMISSION_DECISIONS}>
          {(decision, index) => {
            const selected = () => permissionChoice() === index()
            return (
              <text>
                <span
                  {...sg(
                    selected() ? sem().selectionFg : sem().muted,
                    selected() ? sem().selectionBg : "transparent",
                  )}
                >
                  {`${selected() ? " › " : "   "}${labelFor(decision)} `}
                </span>
              </text>
            )
          }}
        </For>
        <text fg={sem().faint}>↑/↓ choose · enter confirm · y/a/A/n quick</text>
      </box>
    </box>
  )
}
