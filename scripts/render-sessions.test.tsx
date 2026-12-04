/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { SessionsPanel } from "../src/components/SessionsPanel"
import * as store from "../src/store"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

store.adoptIdSeq([{ id: "asst-40", role: "assistant", parts: [] }])
check("resumes ids without collisions", store.nextId("user") === "user-41")

store.setSessionId("current")
store.setSessionsList([
  { id: "current", title: "current session title", updatedAt: Date.now(), messageCount: 4, model: "Local-Model", mode: "build" },
  { id: "older", title: "Fix the tests", updatedAt: Date.now() - 3_600_000, messageCount: 12, model: "Other-Model", mode: "plan" },
])
store.setSessionsIndex(1)
store.setSessionsDelete(undefined)

const setup = await testRender(() => <SessionsPanel />, { width: 100, height: 24 })
await setup.flush()
const frame = setup.captureCharFrame()
check("renders the panel heading", frame.includes("sessions in this directory"))
check("renders a saved session", frame.includes("Fix the tests"))
check("marks the current session", frame.includes("current session title"))
check("shows the footer keys", frame.includes("enter resume") && frame.includes("d delete"))

store.setSessionsDelete({ id: "older", title: "Fix the tests" })
await setup.flush()
const confirm = setup.captureCharFrame()
check("shows the inline delete confirm", confirm.includes("delete") && confirm.includes("y delete"))

setup.renderer.destroy()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
