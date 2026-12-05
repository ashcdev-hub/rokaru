/** @jsxImportSource @opentui/solid */
import { getTheme } from "../theme"
import type { CloudModel } from "../providers"
import { formatCompact } from "../metrics"

export function ProviderPicker(props: { onSelect: (choice: "local" | "cloud") => void }) {
  return (
    <box flexDirection="column" alignItems="center">
      <text fg={getTheme().text}>choose where models come from:</text>
      <text fg={getTheme().text}>{""}</text>
      <select
        focused={true}
        width={64}
        height={5}
        options={[
          { name: "local · oMLX", description: "models already loaded in oMLX", value: "local" },
          { name: "cloud · OpenAI-compatible", description: "models from your config", value: "cloud" },
        ]}
        onSelect={(index: number, option: any) => {
          const choice = (option?.value ?? (index === 0 ? "local" : "cloud")) as "local" | "cloud"
          props.onSelect(choice)
        }}
      />
      <text fg={getTheme().text}>{""}</text>
      <text fg={getTheme().dim}>↑/↓ select · enter confirm</text>
    </box>
  )
}

export function CloudModelPicker(props: {
  models: CloudModel[]
  onSelect: (model: CloudModel) => void
  onAdd: () => void
}) {
  const options = () => [
    ...props.models.map((model) => ({
      name: model.name,
      description:
        model.maxModelLen > 0
          ? `${model.model} · context ${formatCompact(model.maxModelLen)}`
          : model.model,
      value: model.key,
    })),
    { name: "＋ add cloud model", description: "save another OpenAI-compatible endpoint", value: "__add__" },
  ]
  return (
    <box flexDirection="column" alignItems="center">
      <text fg={getTheme().text}>choose a cloud model:</text>
      <text fg={getTheme().text}>{""}</text>
      <select
        focused={true}
        width={72}
        height={Math.min(options().length * 2 + 1, 12)}
        options={options()}
        onSelect={(index: number, option: any) => {
          if ((option?.value ?? "") === "__add__") {
            props.onAdd()
            return
          }
          const chosen =
            props.models.find((model) => model.key === (option?.value ?? "")) ?? props.models[index]
          if (chosen) props.onSelect(chosen)
        }}
      />
      <text fg={getTheme().text}>{""}</text>
      <text fg={getTheme().dim}>↑/↓ select · enter confirm · a add · esc back</text>
    </box>
  )
}
