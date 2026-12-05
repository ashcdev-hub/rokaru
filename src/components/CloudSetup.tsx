/** @jsxImportSource @opentui/solid */
import { createSignal } from "solid-js"
import { useKeyboard } from "@opentui/solid"
import { getTheme } from "../theme"
import { buildCloudModelConfig, DEFAULT_CLOUD_KEY_ENV } from "../providers"
import type { CloudModelConfig } from "../config"

const FIELDS = ["name", "baseURL", "model", "apiKey", "maxModelLen"] as const
type Field = (typeof FIELDS)[number]

const LABELS: Record<Field, string> = {
  name: "name",
  baseURL: "base URL",
  model: "model id",
  apiKey: "API key",
  maxModelLen: "context window",
}

const PLACEHOLDERS: Record<Field, string> = {
  name: "GPT (optional)",
  baseURL: "https://api.openai.com/v1",
  model: "gpt-4.1",
  apiKey: `sk-… (stored in the macOS Keychain)`,
  maxModelLen: "128000 (optional)",
}

export function CloudSetup(props: {
  onSave: (entry: CloudModelConfig, apiKey: string) => void
  onCancel: () => void
}) {
  const [index, setIndex] = createSignal(0)
  const [values, setValues] = createSignal({
    name: "",
    baseURL: "",
    model: "",
    apiKey: "",
    maxModelLen: "",
  })
  const [error, setError] = createSignal("")

  const setValue = (field: Field, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    if (error().length > 0) setError("")
  }

  const move = (delta: number) => {
    setIndex((current) => (current + delta + FIELDS.length) % FIELDS.length)
  }

  const save = () => {
    const built = buildCloudModelConfig(values())
    if (!built.ok) {
      setError(built.error)
      return
    }
    props.onSave(built.value, values().apiKey.trim())
  }

  const nextOrSave = () => {
    if (index() < FIELDS.length - 1) {
      move(1)
      return
    }
    save()
  }

  useKeyboard((key) => {
    if (key.name === "escape") {
      key.preventDefault()
      props.onCancel()
      return
    }
    if (key.name === "tab") {
      key.preventDefault()
      move(key.shift ? -1 : 1)
    }
  })

  const keyStatus = () =>
    values().apiKey.trim().length > 0
      ? "key will be saved in the macOS Keychain · never written to config"
      : `no key entered · will use ${DEFAULT_CLOUD_KEY_ENV} env or a saved Keychain key`

  return (
    <box flexDirection="column" alignItems="center">
      <text fg={getTheme().text}>add an OpenAI-compatible cloud model</text>
      <text fg={getTheme().dim}>connects immediately; the key is never written to config</text>
      <text fg={getTheme().text}>{""}</text>
      {FIELDS.map((field, row) => (
        <box flexDirection="row" alignItems="center" height={1}>
          <text width={16} fg={index() === row ? getTheme().accent : getTheme().dim}>
            {LABELS[field]}
          </text>
          <input
            width={56}
            focused={index() === row}
            value={values()[field]}
            placeholder={PLACEHOLDERS[field]}
            placeholderColor={getTheme().dim}
            backgroundColor={getTheme().panelBg}
            focusedBackgroundColor={getTheme().panelBg}
            textColor={getTheme().text}
            focusedTextColor={getTheme().text}
            onInput={(value: string) => setValue(field, value)}
            onSubmit={nextOrSave}
          />
        </box>
      ))}
      <text fg={getTheme().text}>{""}</text>
      <text fg={values().apiKey.trim().length > 0 ? getTheme().good : getTheme().warn}>{keyStatus()}</text>
      <text fg={error().length > 0 ? getTheme().bad : getTheme().dim}>
        {error().length > 0 ? error() : "tab next · shift+tab back · enter save · esc cancel"}
      </text>
    </box>
  )
}
