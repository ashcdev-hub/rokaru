/** @jsxImportSource @opentui/solid */
import { For } from "solid-js"
import { loadLogo } from "../ascii"
import { getSemanticTheme, sg } from "../theme"

export function AsciiLogo() {
  const rows = loadLogo()
  const colour = () => getSemanticTheme().accent
  return (
    <box flexDirection="column">
      <For each={rows}>
        {(row) => (
          <text>
            <For each={row}>{(piece) => <span {...sg(colour())}>{piece.text}</span>}</For>
          </text>
        )}
      </For>
    </box>
  )
}
