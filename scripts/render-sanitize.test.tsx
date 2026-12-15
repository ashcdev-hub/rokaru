/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { MessageList } from "../src/components/MessageList"
import * as store from "../src/store"

const HAS_CTRL = /[\u0000-\u0008\u000b-\u001f\u007f]/

store.setExpandTools(false)
store.addUserMessage("render a transcript with captured terminal output")
const id = store.startAssistantMessage()
store.appendStream(id, "text", "\u001b[?1002h\u001b[?1003h\u001b[14t captured\u0000 frame answer\u0007 text")
store.commitStream()
store.addToolPart(id, "call_1", "bash", '{"command":"\u001b[?1002h"}')
store.updateToolPart(id, "call_1", {
  status: "ok",
  result: `exit 0\n\u001b[?1003h${"x".repeat(5000)}`,
})
store.setStatus("idle")

// Tall enough for the (now correctly wrapped) 800-char collapsed tool result,
// so the assistant text above it stays in view.
const setup = await testRender(() => <MessageList />, { width: 70, height: 40 })
await setup.flush()
await new Promise((r) => setTimeout(r, 60))
const frame = setup.captureCharFrame()

const storeHasCtrl = () =>
  store.messages().some((m) =>
    m.parts.some((p) =>
      p.kind === "tool"
        ? HAS_CTRL.test(p.args) || HAS_CTRL.test(p.result) || (p.diff ?? []).some((line) => HAS_CTRL.test(line.text))
        : HAS_CTRL.test(p.text),
    ),
  )

const checks: [string, boolean][] = [
  ["store is sanitized", !storeHasCtrl()],
  ["frame has no control bytes", !HAS_CTRL.test(frame)],
  ["captured text survives", frame.includes("captured")],
  ["answer text survives", frame.includes("answer")],
  ["long line does not crash", frame.length > 0],
]

const ok = checks.every(([, v]) => v)
for (const [name, v] of checks) console.log(`${v ? "PASS" : "FAIL"}  ${name}`)
setup.renderer.destroy()
process.exit(ok ? 0 : 1)
