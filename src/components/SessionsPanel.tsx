/** @jsxImportSource @opentui/solid */
import { For, Show, createMemo } from "solid-js"
import { getTheme, sg } from "../theme"
import { formatRelativeTime } from "../sessions"
import { sessionId, sessionsDelete, sessionsIndex, sessionsList } from "../store"
import { windowStart } from "../listWindow"

const WINDOW = 12

export function SessionsPanel() {
  const visible = createMemo(() => {
    const list = sessionsList()
    const start = windowStart(sessionsIndex(), list.length, WINDOW)
    return { start, items: list.slice(start, start + WINDOW) }
  })

  return (
    <box width="100%" height="100%" flexDirection="column" justifyContent="center" alignItems="center">
      <box
        flexDirection="column"
        width={80}
        border
        borderStyle="rounded"
        borderColor={getTheme().accent}
        backgroundColor={getTheme().panelBg}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={getTheme().accent}>
          <b>sessions in this directory</b>
        </text>
        <text fg={getTheme().dim}>
          {sessionId().length > 0 ? "saved locally · enter resumes a snapshot" : "saved locally"}
        </text>
        <text fg={getTheme().dim}>{""}</text>
        <Show
          when={sessionsList().length > 0}
          fallback={<text fg={getTheme().dim}>(no saved sessions here yet)</text>}
        >
          <For each={visible().items}>
            {(item, index) => {
              const at = () => visible().start + index()
              const selected = () => sessionsIndex() === at()
              const current = () => item.id === sessionId()
              return (
                <text>
                  <span {...sg(selected() ? getTheme().good : getTheme().dim)}>{selected() ? "▶ " : "  "}</span>
                  <span {...sg(current() ? getTheme().accent : getTheme().dim)}>{current() ? "● " : "  "}</span>
                  <span {...sg(getTheme().text)}>{`${item.title.slice(0, 28).padEnd(28)}`}</span>
                  <span {...sg(getTheme().dim)}>
                    {`  ${String(item.messageCount).padStart(3)} msgs · ${formatRelativeTime(item.updatedAt)} · ${item.model.slice(0, 16)}`}
                  </span>
                </text>
              )
            }}
          </For>
        </Show>
        <text fg={getTheme().dim}>{""}</text>
        <Show when={sessionsDelete()}>
          {(target) => (
            <text>
              <span {...sg(getTheme().warn)}>{"delete "}</span>
              <span {...sg(getTheme().text)}>{target().title.slice(0, 40)}</span>
              <span {...sg(getTheme().dim)}>{"?  "}</span>
              <span {...sg(getTheme().bad)}>{"y delete"}</span>
              <span {...sg(getTheme().dim)}>{" · "}</span>
              <span {...sg(getTheme().good)}>{"n cancel"}</span>
            </text>
          )}
        </Show>
        <text fg={getTheme().dim}>
          ↑/↓ move · enter resume · n new · d delete · esc close
        </text>
      </box>
    </box>
  )
}
