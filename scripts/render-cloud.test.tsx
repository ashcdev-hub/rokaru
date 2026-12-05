/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { Startup } from "../src/App"
import { CloudSetup } from "../src/components/CloudSetup"
import type { CloudModel } from "../src/providers"
import type { CloudModelConfig } from "../src/config"
import { setReduceMotion } from "../src/store"

setReduceMotion(true)

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

const cloudModels: CloudModel[] = [
  { key: "GPT · gpt-4.1", name: "GPT", baseURL: "https://api.openai.com/v1", model: "gpt-4.1", apiKeyEnv: "OPENAI_API_KEY", maxModelLen: 128000 },
  { key: "Claude · claude-sonnet-4", name: "Claude", baseURL: "https://openrouter.ai/api/v1", model: "claude-sonnet-4", apiKeyEnv: "OPENROUTER_API_KEY", maxModelLen: 0 },
]

function startup(phase: "provider" | "cloud-pick" | "cloud-form") {
  return testRender(
    () => (
      <Startup
        phase={phase}
        message=""
        models={[]}
        cloudModels={cloudModels}
        onSelect={() => {}}
        onSelectCloud={() => {}}
        onSelectProvider={() => {}}
        onAddCloud={() => {}}
        onSaveCloud={() => {}}
        onCancelCloud={() => {}}
      />
    ),
    { width: 120, height: 40 },
  )
}

const provider = await startup("provider")
const providerFrame = await provider.waitForFrame((frame) => frame.includes("cloud · OpenAI-compatible"))
check("provider screen asks where models come from", providerFrame.includes("choose where models come from"))
check("provider screen offers local", providerFrame.includes("local · oMLX"))
check("provider screen offers cloud", providerFrame.includes("cloud · OpenAI-compatible"))
provider.renderer.destroy()

const cloud = await startup("cloud-pick")
const cloudFrame = await cloud.waitForFrame(
  (frame) => frame.includes("GPT") && frame.includes("Claude") && frame.includes("add cloud model"),
)
check("cloud picker lists configured models", cloudFrame.includes("GPT") && cloudFrame.includes("Claude"))
check("cloud picker shows model ids", cloudFrame.includes("gpt-4.1"))
check("cloud picker offers adding another", cloudFrame.includes("add cloud model"))
cloud.renderer.destroy()

const form = await startup("cloud-form")
const formFrame = await form.waitForFrame((frame) => frame.includes("add an OpenAI-compatible cloud model"))
check("cloud form says what it does", formFrame.includes("add an OpenAI-compatible cloud model"))
check("cloud form has endpoint field", formFrame.includes("base URL"))
check("cloud form has model field", formFrame.includes("model id"))
check("cloud form has an API key field", formFrame.includes("API key"))
check("cloud form stores the key in the Keychain", formFrame.includes("macOS Keychain"))
form.renderer.destroy()

let saved: CloudModelConfig | undefined
let savedKey = ""
const interactive = await testRender(
  () => <CloudSetup onSave={(entry, key) => ((saved = entry), (savedKey = key))} onCancel={() => {}} />,
  { width: 110, height: 35 },
)
await interactive.flush()
await (interactive as any).mockInput.typeText("Mock")
await (interactive as any).mockInput.pressTab()
await (interactive as any).mockInput.typeText("http://127.0.0.1:9876/v1")
await (interactive as any).mockInput.pressTab()
await (interactive as any).mockInput.typeText("mock-model")
await (interactive as any).mockInput.pressTab()
await (interactive as any).mockInput.typeText("sk-test-key")
await (interactive as any).mockInput.pressTab()
await (interactive as any).mockInput.pressEnter()
await interactive.flush()
check(
  "form saves a valid entry and its key",
  saved?.name === "Mock" &&
    saved?.model === "mock-model" &&
    saved?.baseURL === "http://127.0.0.1:9876/v1" &&
    savedKey === "sk-test-key",
  JSON.stringify({ saved, savedKey }),
)
interactive.renderer.destroy()

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
