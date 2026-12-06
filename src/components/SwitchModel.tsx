/** @jsxImportSource @opentui/solid */
import { createSignal, onMount, Show } from "solid-js"
import { getTheme } from "../theme"
import { chatCapableModels, listModels, type ModelInfo } from "../omlx"
import { friendlyError } from "../errors"
import { formatCompact } from "../metrics"
import type { CloudModel } from "../providers"
import * as store from "../store"

export type SwitchChoice =
  | { kind: "local"; model: ModelInfo }
  | { kind: "cloud"; model: CloudModel }
  | { kind: "add" }

export function SwitchModel(props: {
  baseURL: string
  apiKey: string
  cloudModels: CloudModel[]
  // When set, the current cloud model is marked in the list.
  currentCloud?: CloudModel
  onSelect: (choice: SwitchChoice) => void
}) {
  const [models, setModels] = createSignal<ModelInfo[]>(store.models())
  const [error, setError] = createSignal("")
  const cloudList = () => props.cloudModels ?? []

  onMount(() => {
    if (cloudList().length > 0) return
    void (async () => {
      try {
        const fresh = chatCapableModels(
          await listModels({ baseURL: props.baseURL, apiKey: props.apiKey }),
        )
        if (fresh.length > 0) {
          setModels(fresh)
          store.setModels(fresh)
        }
      } catch (err) {
        // Keep the previously known list; just note we couldn't refresh.
        setError(friendlyError(err, { baseURL: props.baseURL }))
      }
    })()
  })

  // One flat list: local models first, then cloud, then the add row. Values
  // are prefixed so ids that collide across providers stay distinguishable.
  const options = () => {
    const local = models().map((m) => ({
      name: m.id,
      description: `local · context ${formatCompact(m.maxModelLen)}`,
      value: `local:${m.id}`,
    }))
    const cloud = cloudList().map((m) => ({
      name: m.name,
      description: `cloud · ${m.model}${m.maxModelLen > 0 ? ` · context ${formatCompact(m.maxModelLen)}` : ""}`,
      value: `cloud:${m.key}`,
    }))
    return [...local, ...cloud, { name: "＋ add cloud model", description: "save another OpenAI-compatible endpoint", value: "__add__" }]
  }

  const choose = (value: string) => {
    if (value === "__add__") {
      props.onSelect({ kind: "add" })
      return
    }
    const [kind, ...rest] = value.split(":")
    const tail = rest.join(":")
    if (kind === "cloud") {
      const chosen = cloudList().find((m) => m.key === tail)
      if (chosen) props.onSelect({ kind: "cloud", model: chosen })
      return
    }
    const chosen = models().find((m) => m.id === tail)
    if (chosen) props.onSelect({ kind: "local", model: chosen })
  }

  return (
    <box flexDirection="column" alignItems="center" justifyContent="center" width="100%" height="100%">
      <box flexDirection="column" alignItems="center">
        <text fg={getTheme().accent}>
          <b>switch model</b>
        </text>
        <text fg={getTheme().dim}>
          {store.provider() === "cloud" && props.currentCloud
            ? `current: ☁ ${props.currentCloud.name} · ${props.currentCloud.model}`
            : `current: ${store.model() || "none"}`}
        </text>
        <text fg={getTheme().text}>{""}</text>
        <Show
          when={options().length > 1}
          fallback={<text fg={getTheme().dim}>loading models…</text>}
        >
          <select
            focused={true}
            width={72}
            height={Math.min(options().length * 2 + 1, 14)}
            options={options()}
            onSelect={(index: number, option: any) => {
              const value = option?.value ?? options()[index]?.value
              if (value) choose(value)
            }}
          />
        </Show>
        <text fg={getTheme().text}>{""}</text>
        <Show when={error().length > 0}>
          <text fg={getTheme().warn}>{error()}</text>
        </Show>
        <text fg={getTheme().dim}>↑/↓ select · enter confirm · esc cancel</text>
      </box>
    </box>
  )
}