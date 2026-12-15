/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { MessageList } from "../src/components/MessageList"
import * as store from "../src/store"

store.addUserMessage("show me the markdown")
const id = store.startAssistantMessage()
const md = [
  "# Heading one",
  "",
  "A line with *italic* and **bold** and `code` and [docs](https://example.com).",
  "",
  "1. first item",
  "2. second item",
  "",
  "```ts",
  "const answer: number = 42",
  "```",
  "",
  "| Model | Score |",
  "| --- | --- |",
  "| GPT | 9 |",
  "| Qwen | 8 |",
].join("\n")
store.appendText(id, "text", md)
store.setStatus("idle")

const setup = await testRender(() => <MessageList />, { width: 70, height: 28 })
await setup.flush()
// Paragraphs/headings highlight asynchronously through the native renderer.
await new Promise((r) => setTimeout(r, 400))
await setup.flush()
const frame = setup.captureCharFrame()
console.log(frame)

const checks: [string, boolean][] = [
  ["heading text", frame.includes("Heading one")],
  ["heading markup concealed", !frame.includes("# Heading")],
  ["bold text", frame.includes("bold") && !frame.includes("**bold**")],
  ["italic text", frame.includes("italic") && !frame.includes("*italic*")],
  ["inline code", frame.includes("code") && !frame.includes("`code`")],
  ["link label", frame.includes("docs")],
  ["ordered list items", frame.includes("first item") && frame.includes("second item")],
  ["ordered list markers", frame.includes("1.") && frame.includes("2.")],
  ["fenced code line", frame.includes("const answer: number = 42") && !frame.includes("```")],
  ["table header cells", frame.includes("Model") && frame.includes("Score")],
  ["table body cells", frame.includes("GPT") && frame.includes("Qwen") && frame.includes("9") && frame.includes("8")],
]
const ok = checks.every(([, v]) => v)
for (const [name, v] of checks) console.log(`${v ? "PASS" : "FAIL"}  ${name}`)
setup.renderer.destroy()
process.exit(ok ? 0 : 1)
