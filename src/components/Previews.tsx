/** @jsxImportSource @opentui/solid */
import { imageInfo, NativeImage } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { For, Show, createSignal, onCleanup } from "solid-js"
import { getTheme } from "../theme"
import { sidebarCols, workspace, showToast } from "../store"
import { basename, resolve } from "node:path"
import { spawn } from "node:child_process"
import { isSensitivePath } from "../sensitive"
import { mimeFor } from "../image"
import { copyToClipboard } from "../clipboard"
import { sanitizeTerminalText } from "../sanitize"

// Never hand ImageRenderable a string: a restored attachment isn't a trusted URL or path.
function thumbnail(url: string) {
  if (typeof url !== "string" || url.length > 17_000_000 || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(url)) return
  try {
    const bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64")
    const { width, height } = imageInfo(bytes)
    if (width * height > 24_000_000) return
    const source = NativeImage.decode(bytes)
    try {
      const scale = Math.min(1, 960 / width, 720 / height)
      const image = scale === 1 ? source.retain() : source.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) })
      return { image, width, height, kb: Math.ceil(bytes.length / 1024) }
    } finally { source.dispose() }
  } catch { return }
}

function Preview(props: { url: string; label: string; paired: boolean; path?: string }) {
  const dims = useTerminalDimensions()
  const [large, setLarge] = createSignal(false)
  const [hidden, setHidden] = createSignal(false)
  const thumb = thumbnail(props.url)
  const path = typeof props.path === "string" && mimeFor(props.path) && !/[\x00-\x1f]/.test(props.path) ? resolve(workspace(), props.path) : ""
  const open = (reveal: boolean) => {
    const fail = () => showToast("Could not open the original image", "warn")
    if (!path || isSensitivePath(path)) return fail()
    const child = spawn("/usr/bin/open", reveal ? ["-R", path] : ["-a", "Preview", path], { stdio: "ignore" })
    child.on("error", fail).on("exit", code => { if (code) fail() })
  }
  if (!thumb) return <text fg={getTheme().dim}>{props.label} · preview unavailable</text>
  onCleanup(() => thumb.image.dispose())
  const width = () => Math.max(8, Math.floor((dims().width - sidebarCols() - 10) / (props.paired && !large() ? 2 : 1)))
  const height = () => Math.max(1, Math.min(Math.ceil(width() * thumb.height / thumb.width / 2), Math.floor(dims().height * (large() ? 0.75 : 0.35))))
  return (
    <box width={width()} flexDirection="column">
      <Show when={!hidden()}>
        <image source={thumb.image} protocol="auto" fit="fit" width={width()} height={height()} onMouseDown={() => setLarge(v => !v)} />
      </Show>
      <text fg={getTheme().dim} onMouseDown={() => setHidden(v => !v)}>
        {`${hidden() ? "▸" : "▾"} ${props.label} · ${thumb.width}×${thumb.height} · ${thumb.kb} KB`}
      </text>
      <Show when={path && process.platform === "darwin"}>
        <box flexDirection="row" flexWrap="wrap">
          <text fg={getTheme().meter} onMouseDown={() => open(false)}>Preview  </text>
          <text fg={getTheme().meter} onMouseDown={() => open(true)}>Finder  </text>
          <text fg={getTheme().meter} onMouseDown={() => copyToClipboard(path)}>Copy path</text>
        </box>
      </Show>
    </box>
  )
}

export function Previews(props: { urls: string[]; labels?: string[]; paths?: string[] }) {
  const dims = useTerminalDimensions()
  const label = (i: number) => {
    const path = props.paths?.[i]
    const prefix = props.paths && props.urls.length === 2 ? (i ? "After · " : "Before · ") : ""
    return prefix + sanitizeTerminalText(typeof path === "string" ? basename(path) : props.labels?.[i] ?? `Image ${i + 1}`)
  }
  return <box flexDirection="row" flexWrap="wrap">
    <For each={props.urls.slice(0, 8)}>{(url, i) => (
      <Preview url={url} label={label(i())} path={props.paths?.[i()]} paired={props.urls.length > 1 && dims().width - sidebarCols() >= 76} />
    )}</For>
  </box>
}
