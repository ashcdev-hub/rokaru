import { DEFAULT_CONFIG } from "../src/config"
import { assertAllowedURL, InsecureRemoteURL, LoopbackViolation } from "../src/guard"
import { buildCloudModelConfig, cloudKeyAccount, configuredCloudModels, findCloudModel, resolveCloudApiKey, resolveModelArgument } from "../src/providers"
import { friendlyError } from "../src/errors"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

check("cloud is empty by default", DEFAULT_CONFIG.cloud.models.length === 0)

const models = configuredCloudModels({
  models: [
    { name: "GPT", baseURL: " https://api.openai.com/v1 ", model: "gpt-4.1", apiKeyEnv: "OPENAI_API_KEY", maxModelLen: 128000 },
    { baseURL: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4" },
    { name: "broken", baseURL: "", model: "nope" },
    { name: "broken too", baseURL: "https://example.com/v1", model: "" },
  ],
})
check("valid cloud entries are kept", models.length === 2, String(models.length))
check("defaults fill in", models[1]?.name === "anthropic/claude-sonnet-4" && models[1]?.apiKeyEnv === "ROKARU_CLOUD_KEY", JSON.stringify(models[1]))
check("names and urls are trimmed", models[0]?.baseURL === "https://api.openai.com/v1" && models[0]?.name === "GPT")
check("context is preserved", models[0]?.maxModelLen === 128000)

const duplicate = configuredCloudModels({
  models: [
    { name: "Same", baseURL: "https://a.example/v1", model: "m" },
    { name: "Same", baseURL: "https://b.example/v1", model: "m" },
  ],
})
check("picker keys stay unique", duplicate[0]?.key !== duplicate[1]?.key, duplicate.map((m) => m.key).join(" / "))

const built = buildCloudModelConfig({
  name: "  Mock  ",
  baseURL: " http://127.0.0.1:9876/v1/ ",
  model: " mock-model ",
  maxModelLen: "8192",
})
check(
  "form builds a normalized entry",
  built.ok &&
    built.value.name === "Mock" &&
    built.value.baseURL === "http://127.0.0.1:9876/v1" &&
    built.value.model === "mock-model" &&
    built.value.apiKeyEnv === "ROKARU_CLOUD_KEY" &&
    built.value.maxModelLen === 8192,
  JSON.stringify(built),
)
check("form requires a model", !buildCloudModelConfig({ baseURL: "https://api.example.com/v1", model: " " }).ok)
check("form refuses remote http", !buildCloudModelConfig({ baseURL: "http://api.example.com/v1", model: "m" }).ok)
check("form rejects a bad env name", !buildCloudModelConfig({ baseURL: "https://api.example.com/v1", model: "m", apiKeyEnv: "bad name" }).ok)
check("form rejects bad context", !buildCloudModelConfig({ baseURL: "https://api.example.com/v1", model: "m", maxModelLen: "lots" }).ok)

check("find by model", findCloudModel(models, "gpt-4.1")?.name === "GPT")
check("find by name", findCloudModel(models, "GPT")?.model === "gpt-4.1")
check("find misses", findCloudModel(models, "missing") === undefined)

process.env.ROKARU_CLOUD_KEY = "  test-key  "
check("key comes from the configured env", resolveCloudApiKey(models[1]!) === "test-key")
delete process.env.ROKARU_CLOUD_KEY
check("missing key is empty", resolveCloudApiKey(models[1]!) === "")
check(
  "keychain account is deterministic",
  cloudKeyAccount({ baseURL: "https://api.example.com/v1/", apiKeyEnv: "OPENAI_API_KEY" }) ===
    "OPENAI_API_KEY@https://api.example.com/v1",
)

function rejects(fn: () => void): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

check("remote urls are rejected by default", rejects(() => assertAllowedURL("https://api.openai.com/v1")))
check("remote https allowed for cloud", assertAllowedURL("https://api.openai.com/v1", { allowRemote: true }).hostname === "api.openai.com")
check("remote http refused", rejects(() => assertAllowedURL("http://api.openai.com/v1", { allowRemote: true })))
check("local http allowed for cloud", assertAllowedURL("http://127.0.0.1:8000/v1", { allowRemote: true }).hostname === "127.0.0.1")

let insecure = false
try {
  assertAllowedURL("http://api.openai.com/v1", { allowRemote: true })
} catch (err) {
  insecure = err instanceof InsecureRemoteURL
}
check("remote http uses the secure-url error", insecure)

let loopback = false
try {
  assertAllowedURL("https://api.openai.com/v1")
} catch (err) {
  loopback = err instanceof LoopbackViolation
}
check("default guard still uses loopback error", loopback)

check(
  "cloud connection errors name the provider",
  friendlyError(new Error("fetch failed"), { provider: "cloud", baseURL: "https://api.example.com/v1" }).includes("cloud provider"),
)
check(
  "cloud auth errors point at the saved key",
  friendlyError(new Error("HTTP 401 Unauthorized"), { provider: "cloud" }).includes("Keychain"),
)
check(
  "local errors still name oMLX",
  friendlyError(new Error("fetch failed")).includes("oMLX"),
)

// --- /model argument resolution across local + cloud ---
const localModels = [
  { id: "qwen3-coder-30b" },
  { id: "Ornith-1.5" },
]
const cloudSet = configuredCloudModels({
  models: [
    { name: "GPT", baseURL: "https://api.openai.com/v1", model: "gpt-4.1" },
    { name: "Sonnet", baseURL: "https://openrouter.ai/api/v1", model: "claude-sonnet-4" },
  ],
})

const byId = resolveModelArgument("gpt-4.1", localModels, cloudSet)
check("cloud model id resolves to cloud", byId?.kind === "cloud" && byId.cloud.model === "gpt-4.1")
const byName = resolveModelArgument("Sonnet", localModels, cloudSet)
check("cloud display name resolves to cloud", byName?.kind === "cloud" && byName.cloud.model === "claude-sonnet-4")
const byLocalId = resolveModelArgument("qwen3-coder-30b", localModels, cloudSet)
check("local id resolves to local", byLocalId?.kind === "local" && byLocalId.local.id === "qwen3-coder-30b")
const byLocalPartial = resolveModelArgument("ornith", localModels, cloudSet)
check("local substring match is case-insensitive", byLocalPartial?.kind === "local" && byLocalPartial.local.id === "Ornith-1.5")
check("unknown arg resolves to nothing", resolveModelArgument("nope", localModels, cloudSet) === undefined)
check("empty arg resolves to nothing", resolveModelArgument("  ", localModels, cloudSet) === undefined)
const cloudWins = resolveModelArgument("gpt-4.1", [{ id: "gpt-4.1-fake" }], cloudSet)
check("cloud exact match wins over local", cloudWins?.kind === "cloud")
const noCloud = resolveModelArgument("ornith", localModels, [])
check("with no cloud models, local still resolves", noCloud?.kind === "local" && noCloud.local.id === "Ornith-1.5")

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
