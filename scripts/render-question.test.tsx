/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { QuestionPanel } from "../src/components/QuestionPanel"
import * as store from "../src/store"
import { getSemanticTheme } from "../src/theme"

const answer = store.requestQuestion("call_single", "Which colour?", [
  { label: "Red" },
  { label: "Blue" },
])
const request = store.question()!

const setup = await testRender(() => <QuestionPanel request={request} />, { width: 72, height: 14 })
await setup.flush()
const baseFrame = setup.captureCharFrame()
console.log(baseFrame)

store.setQuestionEditing(true)
await setup.flush()
const editFrame = setup.captureCharFrame()
console.log(editFrame)

const checks: [string, boolean][] = [
  ["single shows question", baseFrame.includes("Which colour?")],
  ["single lists options", baseFrame.includes("1. Red") && baseFrame.includes("2. Blue")],
  ["single has custom row", baseFrame.includes("type your own answer")],
  ["editing shows textarea placeholder", editFrame.includes("Type your own answer")],
  ["question stays visible while editing", editFrame.includes("Which colour?")],
  ["editing hint shown", editFrame.includes("enter done · esc back")],
]

// Regression: moving the cursor must clear the previous row's fill. OpenTUI
// keeps a span's bg when the new style has bg:undefined, so rows must get an
// explicit "transparent" bg once deselected — otherwise every visited row
// stays filled with muted text on the selection colour.
const spanBg = (needle: string): string => {
  for (const line of setup.captureSpans().lines ?? []) {
    const span = (line.spans ?? []).find((s: any) => (s.text ?? "").includes(needle)) as any
    if (span) return span.bg?.buffer?.join(",") ?? "none"
  }
  return "?"
}
const hexToBuffer = (hex: string): string =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",") + ",255"
store.setQuestionEditing(false)
store.setQuestionIndex(1)
await setup.flush()
checks.push(
  ["previous row fill clears after cursor moves", spanBg("Red") === "0,0,0,0"],
  ["new cursor row gets selection fill", spanBg("Blue") === hexToBuffer(getSemanticTheme().selectionBg)],
)

setup.renderer.destroy()
store.answerQuestion({ kind: "dismissed" })
await answer
const ok = checks.every(([, v]) => v)
for (const [name, v] of checks) console.log(`${v ? "PASS" : "FAIL"}  ${name}`)
process.exit(ok ? 0 : 1)
