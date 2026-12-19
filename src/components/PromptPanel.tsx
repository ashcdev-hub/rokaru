/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js"
import { getSemanticTheme, sg } from "../theme"
import { confirmRequest, interruptMenu, mode, model, networkEnabled, permission, question } from "../store"
import { truncateLabel } from "./ui"

export function PromptPanel(props: { height?: number; children: any }) {
  const sem = () => getSemanticTheme()
  const modeColour = () => (mode() === "plan" ? sem().info : sem().accent)
  // While a question/permission/interrupt panel occupies the prompt slot, the
  // mode footer would just be noise under it — the panel itself is the focus.
  const promptPending = () => Boolean(question() || permission() || interruptMenu() || confirmRequest())
  return (
    <box
      flexDirection="column"
      flexShrink={0}
      height={props.height}
      border
      borderStyle="single"
      borderColor={modeColour()}
      backgroundColor={sem().raised}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="column" flexGrow={1}>
        {props.children}
      </box>
      <Show when={!promptPending()}>
        <text>
          <span {...sg(modeColour(), "transparent")}>
            <b>{mode()}</b>
          </span>
          <span {...sg(sem().muted, "transparent")}>{` · ${truncateLabel(model() || "no model", 44)}`}</span>
          <Show when={networkEnabled()}>
            <span {...sg(sem().warning, "transparent")}>{" · 🌐 net"}</span>
          </Show>
        </text>
      </Show>
    </box>
  )
}
