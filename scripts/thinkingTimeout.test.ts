import { resetHistory, runTurn } from "../src/agent"
import { DEFAULT_CONFIG, loadConfig, type RokaruConfig } from "../src/config"
import * as store from "../src/store"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

const realFetch = globalThis.fetch
let chatCalls = 0
let stallEverything = false

function stallResponse(signal?: AbortSignal): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder()
      controller.enqueue(
        enc.encode('data: {"choices":[{"delta":{"reasoning_content":"still thinking"}}]}\n\n'),
      )
      const onAbort = () => {
        try {
          controller.error(new DOMException("aborted", "AbortError"))
        } catch {
          // already closed
        }
      }
      if (signal) {
        if (signal.aborted) onAbort()
        else signal.addEventListener("abort", onAbort, { once: true })
      }
    },
  })
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

function doneResponse(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder()
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"done"}}]}\n\n'))
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'))
      controller.enqueue(enc.encode("data: [DONE]\n"))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url)
  if (u.endsWith("/chat/completions")) {
    chatCalls++
    if (stallEverything || chatCalls === 1) return stallResponse(init?.signal)
    return doneResponse()
  }
  return new Response("{}", { status: 404, headers: { "content-type": "application/json" } })
}) as typeof fetch

function testConfig(): RokaruConfig {
  return { ...loadConfig(), agent: { thinkingTimeoutMs: 300 } }
}

function turnOptions(config: RokaruConfig) {
  return {
    baseURL: "http://127.0.0.1:8000/v1",
    apiKey: "k",
    model: "m",
    modelLimit: 32768,
    config,
    workspace: process.cwd(),
    signal: new AbortController().signal,
    skills: [],
  }
}

const allText = () =>
  store
    .messages()
    .flatMap((m) => m.parts)
    .map((p) => (p.kind === "text" ? p.text : ""))
    .join("\n")

store.setModel("m")
store.setModelLimit(32768)
store.setWorkspace(process.cwd())

// Default thinking deadline
check("default thinkingTimeoutMs is 90s", DEFAULT_CONFIG.agent.thinkingTimeoutMs === 90_000)

// Case A: first stream stalls in reasoning, injected retry answers
chatCalls = 0
stallEverything = false
await runTurn(turnOptions(testConfig()), "hello")
check("stall-then-answer: chat called twice", chatCalls === 2, `calls=${chatCalls}`)
check("stall-then-answer: reply landed", allText().includes("done"))
check("stall-then-answer: status idle", store.status() === "idle", `status=${store.status()}`)

// Case B: every stream stalls — 1 try + 2 injected retries, then clean stop
store.resetSession()
resetHistory()
chatCalls = 0
stallEverything = true
await runTurn(turnOptions(testConfig()), "hello again")
check("always-stall: chat called 3 times (1 + 2 retries)", chatCalls === 3, `calls=${chatCalls}`)
check("always-stall: status idle", store.status() === "idle", `status=${store.status()}`)
check("always-stall: info message explains", allText().includes("thinking"), allText().slice(-200))

globalThis.fetch = realFetch
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
