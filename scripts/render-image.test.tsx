/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { ChatView } from "../src/components/ChatView"
import * as store from "../src/store"

store.setWorkspace("/Users/ash/dev/rokaru")
store.setModel("Ornith-1.5-35B-A3B-oQ6e-fixed-mtp")
store.setModelLimit(131072)
store.setMetrics({
  ttft: 1.5,
  tps: 27.4,
  outputTokens: 234,
  promptTokens: 21400,
  cachedTokens: 18000,
  contextLimit: 131072,
  model: "Ornith-1.5-35B-A3B-oQ6e-fixed-mtp",
})
store.setContextPercent(16.3)
store.setPromptTokens(21400)

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
store.addUserMessage("what colours are in this image?", ["vision-test.png"], [png])
const id = store.startAssistantMessage()
store.appendText(id, "text", "It is a red square with a blue square in the top-left.")

let handle: any
const setup = await testRender(
  () => <ChatView onSubmit={() => {}} inputHeight={8} onReady={(h) => (handle = h)} />,
  { width: 100, height: 30 },
)
await setup.flush()
await new Promise((r) => setTimeout(r, 200))
await setup.flush()
// Attach an image inline at the cursor, as a drag-and-drop would.
handle.setText("look at this ")
handle.attachImage("~/Desktop/screenshot.png", "data:image/png;base64,AA==")
await setup.flush()
const frame = setup.captureCharFrame()
console.log(frame)

const checks: [string, boolean][] = [
  ["decoded image and caption", frame.includes("vision-test.png · 1×1") && !frame.includes("base64")],
  ["inline [Image 1] token in box", frame.includes("[Image 1]")],
  ["no raw paperclip dump", !frame.includes("📎")],
]
setup.renderer.destroy()
const ok = checks.every(([, v]) => v)
for (const [name, v] of checks) console.log(`${v ? "PASS" : "FAIL"}  ${name}`)
process.exit(ok ? 0 : 1)
