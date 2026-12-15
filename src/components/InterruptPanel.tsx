/** @jsxImportSource @opentui/solid */
import { For } from "solid-js"
import { getSemanticTheme, sg } from "../theme"
import { INTERRUPT_OPTIONS, interruptIndex } from "../store"

// Shown when esc is pressed while the model is working: stop now, finish the
// current tool then stop, or continue.
export function InterruptPanel() {
  const sem = () => getSemanticTheme()
  return (
    <>
      <text fg={sem().warning}>
        <b>interrupt</b>
      </text>
      <text fg={sem().muted}>the model is working. what should happen?</text>
      <text fg={sem().faint}>{""}</text>
      <For each={INTERRUPT_OPTIONS}>
        {(option, index) => {
          const selected = () => interruptIndex() === index()
          return (
            <text>
              <span {...sg(selected() ? sem().selectionFg : sem().muted, selected() ? sem().selectionBg : "transparent")}>
                {`${selected() ? "› " : "  "}${index() + 1}. ${option}`}
              </span>
            </text>
          )
        }}
      </For>
      <text fg={sem().faint}>{`↑/↓ select · enter confirm · 1-${INTERRUPT_OPTIONS.length} quick · esc stop now`}</text>
    </>
  )
}
