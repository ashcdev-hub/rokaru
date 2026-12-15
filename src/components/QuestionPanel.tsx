/** @jsxImportSource @opentui/solid */
import { For, Show } from "solid-js"
import { TextAttributes, defaultTextareaKeyBindings, type KeyBinding, type TextareaRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { getSemanticTheme, sg } from "../theme"
import {
  questionCustomChecked,
  questionCustomText,
  questionEditing,
  questionIndex,
  selectedCount,
  selectedOptions,
  selectQuestionRow,
  setQuestionCustomText,
  setQuestionIndex,
  submitQuestionCustom,
  type QuestionRequest,
} from "../store"

const bindings: KeyBinding[] = [
  ...defaultTextareaKeyBindings.filter(
    (b) => b.action !== "submit" && b.action !== "newline" && !(b.ctrl && b.name === "a" && !b.shift),
  ),
  { name: "return", action: "submit" },
  { name: "kpenter", action: "submit" },
  { name: "return", shift: true, action: "newline" },
  { name: "return", meta: true, action: "newline" },
  { name: "return", ctrl: true, action: "newline" },
  { name: "linefeed", action: "newline" },
]

export function QuestionPanel(props: { request: QuestionRequest }) {
  const renderer = useRenderer()
  const sem = () => getSemanticTheme()
  const multi = () => props.request.multiSelect === true
  const customRow = () => props.request.options.length
  const submitRow = () => props.request.options.length + 1
  let ref: TextareaRenderable | undefined

  const hasSelection = () => {
    try {
      return !!renderer.getSelection()?.getSelectedText()
    } catch {
      return false
    }
  }
  const moveCursor = (row: number) => {
    if (!hasSelection()) setQuestionIndex(row)
  }
  const pickRow = (row: number) => {
    if (!hasSelection()) selectQuestionRow(row)
  }

  const customText = () => questionCustomText().trim()
  const customSummary = () => {
    const text = customText()
    return text.length > 24 ? `${text.slice(0, 23)}…` : text
  }
  const selectedTotal = () => selectedCount() + (questionCustomChecked() && customText().length > 0 ? 1 : 0)

  return (
    <box flexDirection="column">
      <text fg={sem().text}>{props.request.question}</text>
      <Show when={multi()}>
        <text fg={sem().faint}>{`${selectedCount()} selected`}</text>
      </Show>
      <text fg={sem().faint}>{""}</text>
      <For each={props.request.options}>
        {(option, index) => {
          // Read questionIndex() inside the row so each row tracks it
          // independently (previously the highlight stuck on visited rows).
          const row = index()
          const cursor = () => questionIndex() === row
          const checked = () => multi() && selectedOptions()[row] === true
          const bg = () => (cursor() ? sem().selectionBg : "transparent")
          const fg = () => (cursor() ? sem().selectionFg : checked() ? sem().text : sem().muted)
          const marker = () => (multi() ? (selectedOptions()[row] ? "☑" : "☐") : cursor() ? "◉" : "○")
          const label = () => ` ${cursor() ? "›" : " "} ${marker()} ${row + 1}. ${option.label}`
          return (
            <text onMouseDown={() => moveCursor(row)} onMouseUp={() => pickRow(row)}>
              <span {...sg(fg(), bg(), checked() ? TextAttributes.BOLD : TextAttributes.NONE)}>{label()}</span>
              <Show when={option.description}>
                <span {...sg(cursor() ? sem().selectionFg : sem().faint, bg())}>{`   ${option.description}`}</span>
              </Show>
              <span {...sg(fg(), bg())}>{" "}</span>
            </text>
          )
        }}
      </For>
      <text onMouseDown={() => moveCursor(customRow())} onMouseUp={() => pickRow(customRow())}>
        <span
          {...sg(
            questionIndex() === customRow()
              ? sem().selectionFg
              : multi() && questionCustomChecked()
                ? sem().text
                : sem().muted,
            questionIndex() === customRow() ? sem().selectionBg : "transparent",
            multi() && questionCustomChecked() ? TextAttributes.BOLD : TextAttributes.NONE,
          )}
        >
          {multi()
            ? ` ${questionIndex() === customRow() ? "›" : " "} ${questionCustomChecked() ? "☑" : "☐"} ${
                customRow() + 1
              }. type your own answer${customText() ? `: ${customSummary()}` : ""} `
            : ` ${questionIndex() === customRow() ? "›" : " "} ${customRow() + 1}. ✎ type your own answer `}
        </span>
      </text>
      <Show when={multi()}>
        <text onMouseDown={() => moveCursor(submitRow())} onMouseUp={() => pickRow(submitRow())}>
          <span
            {...sg(
              questionIndex() === submitRow() ? sem().selectionFg : sem().muted,
              questionIndex() === submitRow() ? sem().selectionBg : "transparent",
            )}
          >
            {` ${questionIndex() === submitRow() ? "›" : " "} ${submitRow() + 1}. ✓ submit (${selectedTotal()} selected) `}
          </span>
        </text>
      </Show>
      <Show when={questionEditing()}>
        <textarea
          ref={(el: TextareaRenderable) => {
            ref = el
            if (!el) return
            queueMicrotask(() => {
              try {
                el.focus()
              } catch {}
            })
          }}
          width="100%"
          placeholder="Type your own answer"
          placeholderColor={sem().muted}
          textColor={sem().text}
          focusedTextColor={sem().text}
          minHeight={1}
          maxHeight={6}
          initialValue={questionCustomText()}
          keyBindings={bindings}
          onContentChange={() => setQuestionCustomText(ref?.plainText ?? "")}
          onSubmit={() => submitQuestionCustom()}
        />
      </Show>
      <text fg={sem().faint}>{""}</text>
      <text fg={sem().faint}>
        {questionEditing()
          ? "enter done · esc back"
          : multi()
            ? "↑↓ move · enter toggle · s submit · type to answer · esc dismiss"
            : "↑↓ select · enter submit · type to answer · esc dismiss"}
      </text>
    </box>
  )
}
