/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js"
import { testRender } from "@opentui/solid"
import { ChatView } from "../src/components/ChatView"
import { ThemePanel } from "../src/components/ThemePanel"
import { SwitchModel } from "../src/components/SwitchModel"
import * as store from "../src/store"
import { activeThemeName, setCurrentTheme } from "../src/theme"
import type { InputHandle } from "../src/components/InputBox"

store.setWorkspace("/Users/ash/dev/rokaru")
store.setModel("Ornith-1.5-35B-A3B-oQ6e-fixed-mtp")
store.setModelLimit(131072)
setCurrentTheme("onyx")

// --- Busy: slash commands submit immediately, plain text reaches the app queue ---
store.setStatus("streaming")
const submitted: string[] = []
let handle: InputHandle | undefined
const busy = await testRender(
  () => (
    <ChatView
      onSubmit={(text) => submitted.push(text)}
      inputHeight={5}
      onReady={(h) => (handle = h)}
      onContentChange={(v) => store.setInputValue(v)}
    />
  ),
  { width: 100, height: 30 },
)
await busy.flush()

handle?.setText("/themes")
await busy.flush()
await (busy as any).mockInput.pressEnter()
await busy.flush()
const slashWhileBusy = submitted.includes("/themes")

handle?.setText("hello draft")
await busy.flush()
await (busy as any).mockInput.pressEnter()
await busy.flush()
const plainWhileBusyQueued = submitted.at(-1) === "hello draft" && handle?.getText() === ""
handle?.setText("idle message")

store.setStatus("idle")
await busy.flush()
await (busy as any).mockInput.pressEnter()
await busy.flush()
const plainWhenIdle = submitted.at(-1) === "idle message"
busy.renderer.destroy()
store.setInputValue("")

// --- Overlay: theme panel floats over a live (streaming) chat + sidebar ---
store.resetSession()
store.addUserMessage("overlayseedmarker")
store.setStatus("streaming")
store.setThemeCustom(false)
store.setThemeIndex(0)
store.setThemePanel(true)
store.setInputValue("/mo") // would open the command menu if it weren't suppressed
const themes = await testRender(
  () => (
    <box width="100%" height="100%">
      <ChatView onSubmit={() => {}} inputHeight={5} onContentChange={(v) => store.setInputValue(v)} />
      <Show when={store.themePanel()}>
        <box position="absolute" top={0} left={0} width="100%" height="100%">
          <ThemePanel />
        </box>
      </Show>
    </box>
  ),
  { width: 140, height: 36 },
)
await themes.flush()
const themeFrame = themes.captureCharFrame()
console.log(themeFrame)
const themeOverlay = themeFrame.includes("themes") && themeFrame.includes("nocturne")
const chatAroundTheme = themeFrame.includes("overlayseedmarker") && themeFrame.includes("streaming")
const sidebarAroundTheme = themeFrame.includes("rokaru")
const commandMenuSuppressed = !themeFrame.includes("tab to complete")

// Live preview: the App handler calls setCurrentTheme(highlighted) on
// navigate and restores the base theme on esc. Simulate both steps over
// the still-mounted chat and confirm the overlay survives the switch.
store.setThemeIndex(3)
setCurrentTheme("nocturne")
await themes.flush()
const previewFrame = themes.captureCharFrame()
const previewAppliesLive = activeThemeName() === "nocturne" && previewFrame.includes("themes") && previewFrame.includes("overlayseedmarker")
setCurrentTheme("onyx") // esc: back to the theme active when the panel opened
await themes.flush()
const previewReverts = activeThemeName() === "onyx"
themes.renderer.destroy()
store.setThemePanel(false)
store.setStatus("idle")
store.setInputValue("")

// --- Overlay: the model <select> draws above the chat underneath ---
store.setSwitchingModel(true)
const picker = await testRender(
  () => (
    <box width="100%" height="100%">
      <ChatView onSubmit={() => {}} inputHeight={5} onContentChange={(v) => store.setInputValue(v)} />
      <Show when={store.switchingModel()}>
        <box position="absolute" top={0} left={0} width="100%" height="100%">
          <SwitchModel
            baseURL="http://127.0.0.1:8000/v1"
            apiKey=""
            cloudModels={[
              { key: "GPT · gpt-4.1", name: "GPT", baseURL: "https://api.openai.com/v1", model: "gpt-4.1", apiKeyEnv: "OPENAI_API_KEY", maxModelLen: 128000 },
            ]}
            onSelect={() => {}}
          />
        </box>
      </Show>
    </box>
  ),
  { width: 140, height: 36 },
)
await picker.flush()
const pickerFrame = await picker.waitForFrame((f) => f.includes("GPT") && f.includes("add cloud model"))
const selectOverChat = pickerFrame.includes("switch model") && pickerFrame.includes("overlayseedmarker")
picker.renderer.destroy()
store.setSwitchingModel(false)

const checks: [string, boolean][] = [
  ["slash command submits while busy", slashWhileBusy],
  ["busy follow-up reaches queue and clears draft", plainWhileBusyQueued],
  ["plain text submits when idle", plainWhenIdle],
  ["theme panel overlays chat", themeOverlay],
  ["chat + streaming state visible around theme panel", chatAroundTheme],
  ["sidebar visible around theme panel", sidebarAroundTheme],
  ["command menu suppressed under panel", commandMenuSuppressed],
  ["theme preview applies live over chat", previewAppliesLive],
  ["theme preview reverts on esc (base restored)", previewReverts],
  ["model select draws over chat", selectOverChat],
]

const ok = checks.every(([, v]) => v)
for (const [name, v] of checks) console.log(`${v ? "PASS" : "FAIL"}  ${name}`)
process.exit(ok ? 0 : 1)
