// Provider selection and cloud-model config helpers. The runtime still talks
// OpenAI-compatible HTTP for both oMLX and cloud, but cloud endpoints are remote
// and opt-in, so they need separate base URLs and keys.

import { CLOUD_KEYCHAIN_SERVICE, keychainGet, keychainSet, type CloudConfig, type CloudModelConfig } from "./config"
import { assertAllowedURL } from "./guard"

export type ProviderKind = "omlx" | "cloud"

export interface CloudModel {
  // Unique picker key, since two providers may expose the same model id.
  key: string
  name: string
  baseURL: string
  model: string
  apiKeyEnv: string
  maxModelLen: number
}

export const DEFAULT_CLOUD_KEY_ENV = "ROKARU_CLOUD_KEY"

// Filter invalid config entries and fill defaults. Keeping this pure makes the
// startup picker predictable even if a user hand-edits config.json.
export function configuredCloudModels(cloud: CloudConfig | undefined): CloudModel[] {
  const entries = Array.isArray(cloud?.models) ? cloud.models : []
  const seen = new Set<string>()
  const out: CloudModel[] = []
  entries.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return
    const baseURL = typeof entry.baseURL === "string" ? entry.baseURL.trim() : ""
    const model = typeof entry.model === "string" ? entry.model.trim() : ""
    if (baseURL.length === 0 || model.length === 0) return
    const name =
      typeof entry.name === "string" && entry.name.trim().length > 0 ? entry.name.trim() : model
    const apiKeyEnv =
      typeof entry.apiKeyEnv === "string" && entry.apiKeyEnv.trim().length > 0
        ? entry.apiKeyEnv.trim()
        : DEFAULT_CLOUD_KEY_ENV
    const maxModelLen =
      typeof entry.maxModelLen === "number" && Number.isFinite(entry.maxModelLen) && entry.maxModelLen > 0
        ? Math.floor(entry.maxModelLen)
        : 0
    let key = `${name} · ${model}`
    if (seen.has(key)) key = `${key} (${index + 1})`
    seen.add(key)
    out.push({ key, name, baseURL, model, apiKeyEnv, maxModelLen })
  })
  return out
}

export interface CloudModelDraft {
  name?: string
  baseURL: string
  model: string
  apiKeyEnv?: string
  maxModelLen?: string | number
}

export type CloudModelBuild = { ok: true; value: CloudModelConfig } | { ok: false; error: string }

// Validate the in-app setup form and produce a config entry. Kept pure so the
// same rules apply whether the entry came from the form or a hand-edited file.
export function buildCloudModelConfig(draft: CloudModelDraft): CloudModelBuild {
  const baseURL = String(draft.baseURL ?? "").trim().replace(/\/+$/, "")
  const model = String(draft.model ?? "").trim()
  if (baseURL.length === 0) return { ok: false, error: "base URL is required" }
  if (model.length === 0) return { ok: false, error: "model id is required" }
  try {
    assertAllowedURL(baseURL, { allowRemote: true })
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
  const apiKeyEnv = String(draft.apiKeyEnv ?? "").trim() || DEFAULT_CLOUD_KEY_ENV
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) {
    return { ok: false, error: "API key env must be a valid environment variable name" }
  }
  let maxModelLen: number | undefined
  const rawMax = draft.maxModelLen
  if (typeof rawMax === "number") {
    if (!Number.isFinite(rawMax) || rawMax < 0) return { ok: false, error: "context window must be a positive number" }
    if (rawMax > 0) maxModelLen = Math.floor(rawMax)
  } else if (typeof rawMax === "string" && rawMax.trim().length > 0) {
    const parsed = Number(rawMax.trim())
    if (!Number.isFinite(parsed) || parsed <= 0) return { ok: false, error: "context window must be a positive number" }
    maxModelLen = Math.floor(parsed)
  }
  const name = String(draft.name ?? "").trim()
  const value: CloudModelConfig = { baseURL, model, apiKeyEnv }
  if (name.length > 0) value.name = name
  if (maxModelLen !== undefined) value.maxModelLen = maxModelLen
  return { ok: true, value }
}

function cloudKeyEnv(model: Pick<CloudModelConfig, "apiKeyEnv">): string {
  return typeof model.apiKeyEnv === "string" && model.apiKeyEnv.trim().length > 0
    ? model.apiKeyEnv.trim()
    : DEFAULT_CLOUD_KEY_ENV
}

// Keychain items are scoped to the env override plus endpoint, so different
// providers at the same host can use different keys while models on the same
// endpoint share one.
export function cloudKeyAccount(model: Pick<CloudModelConfig, "baseURL" | "apiKeyEnv">): string {
  const baseURL = String(model.baseURL ?? "").trim().replace(/\/+$/, "")
  return `${cloudKeyEnv(model)}@${baseURL}`
}

export function saveCloudApiKey(model: Pick<CloudModelConfig, "baseURL" | "apiKeyEnv">, apiKey: string): void {
  keychainSet(CLOUD_KEYCHAIN_SERVICE, cloudKeyAccount(model), apiKey)
}

// Resolution order: an explicit env variable wins, then the macOS Keychain item
// saved by the setup form. Nothing is read from config.json.
export function resolveCloudApiKey(model: CloudModel): string {
  const fromEnv = process.env[cloudKeyEnv(model)]
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim()
  return keychainGet(CLOUD_KEYCHAIN_SERVICE, cloudKeyAccount(model)) ?? ""
}

export function findCloudModel(models: CloudModel[], modelOrName: string): CloudModel | undefined {
  return models.find((entry) => entry.model === modelOrName) ?? models.find((entry) => entry.name === modelOrName)
}

// Resolve a `/model <arg>` argument across local and cloud models. Cloud is
// checked first so a cloud model wins on an exact id/name match; local falls
// back to a case-insensitive substring match on the id. Pure so the same rules
// apply from the command line and the palette.
export function resolveModelArgument<T extends { id: string }>(
  arg: string,
  local: T[],
  cloud: CloudModel[],
): { kind: "cloud"; cloud: CloudModel } | { kind: "local"; local: T } | undefined {
  const query = arg.trim().toLowerCase()
  if (query.length === 0) return undefined
  for (const entry of cloud) {
    if (entry.model.toLowerCase() === query || entry.name.toLowerCase() === query) return { kind: "cloud", cloud: entry }
  }
  for (const entry of local) {
    if (entry.id.toLowerCase() === query) return { kind: "local", local: entry }
  }
  for (const entry of local) {
    if (entry.id.toLowerCase().includes(query)) return { kind: "local", local: entry }
  }
  return undefined
}
