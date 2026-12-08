// Wrap plain text to a display width measured in terminal cells. Tool output is
// rendered into a single text node; very long lines rely on the renderer's own
// wrapping, which can under-count the resulting rows and let the next element
// (the turn meta line) overlap. Pre-wrapping keeps every row inside the panel so
// the node height matches its content. Wrapping is conservative: lines may break
// a little early, never late. Only the display is wrapped — copying a tool result
// still uses the raw stored text.

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" })

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f000 && cp <= 0x1f2ff) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x2600 && cp <= 0x27bf)
  )
}

function glyphWidth(segment: string, column: number): number {
  const cp = segment.codePointAt(0) ?? 0
  if (cp === 0x09) return 4 - (column % 4)
  if (cp === 0x200b || cp === 0x200d || (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0
  return isWide(cp) ? 2 : 1
}

function cellWidth(text: string): number {
  let width = 0
  for (const { segment } of GRAPHEMES.segment(text)) width += glyphWidth(segment, width)
  return width
}

function charBreak(word: string, width: number): string[] {
  const out: string[] = []
  let current = ""
  let used = 0
  for (const { segment } of GRAPHEMES.segment(word)) {
    const gw = glyphWidth(segment, used)
    if (used + gw > width && current.length > 0) {
      out.push(current)
      current = ""
      used = 0
    }
    current += segment
    used += gw
  }
  if (current.length > 0) out.push(current)
  return out
}

function wrapLine(line: string, width: number): string[] {
  if (cellWidth(line) <= width) return [line]
  const out: string[] = []
  let current = ""
  let used = 0
  for (const match of line.matchAll(/\S+|\s+/g)) {
    const token = match[0]
    const tokenWidth = cellWidth(token)
    if (token.trim().length === 0) {
      if (used + tokenWidth <= width) {
        current += token
        used += tokenWidth
      }
      continue
    }
    if (used + tokenWidth <= width) {
      current += token
      used += tokenWidth
      continue
    }
    if (current.trimEnd().length > 0) out.push(current.trimEnd())
    current = ""
    used = 0
    if (tokenWidth > width) {
      const pieces = charBreak(token, width)
      for (let i = 0; i < pieces.length - 1; i++) out.push(pieces[i])
      current = pieces[pieces.length - 1] ?? ""
      used = cellWidth(current)
    } else {
      current = token
      used = tokenWidth
    }
  }
  if (current.trimEnd().length > 0 || out.length === 0) out.push(current.trimEnd())
  return out
}

export function wrapText(text: string, width: number): string {
  if (width <= 0 || text.length === 0) return text
  return text
    .split("\n")
    .flatMap((line) => wrapLine(line, width))
    .join("\n")
}
