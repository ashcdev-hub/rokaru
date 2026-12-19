import { readFileSync, statSync } from "node:fs"
import { extname } from "node:path"

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
}

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024

// Split a bracketed-paste payload into path tokens, handling the quoting
// terminals apply to paths containing spaces (e.g. `"my shot.png"`).
// Returns null when the payload is empty. Callers decide whether the tokens
// are usable (e.g. all existing image files).
export function parseDroppedPaths(text: string): string[] | null {
  const paths: string[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, i + 1)
      if (end < 0) return null
      paths.push(text.slice(i + 1, end))
      i = end + 1
    } else {
      let end = i
      while (end < text.length && !/\s/.test(text[end])) end++
      paths.push(text.slice(i, end))
      i = end
    }
  }
  return paths.length > 0 ? paths : null
}

export function mimeFor(path: string): string | undefined {
  return IMAGE_MIME[extname(path).toLowerCase()]
}

export function imageDataUrl(path: string): { dataUrl: string; mime: string; bytes: number } {
  const mime = mimeFor(path)
  if (!mime) throw new Error(`unsupported image type: ${path} (png/jpg/jpeg/gif/webp/bmp)`)
  const stat = statSync(path)
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(`image too large: ${Math.round(stat.size / 1024)} KB (max ${MAX_IMAGE_BYTES / 1024 / 1024} MB)`)
  }
  const base64 = readFileSync(path).toString("base64")
  return { dataUrl: `data:${mime};base64,${base64}`, mime, bytes: stat.size }
}
