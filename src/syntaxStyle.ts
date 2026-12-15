import { SyntaxStyle, type StyleDefinitionInput } from "@opentui/core"
import { activeThemeName, getSemanticTheme, type SemanticTheme } from "./theme"

// Native syntax style shared by every <markdown>, <code> and <diff> renderable.
// Style names mirror what the OpenTUI Markdown renderer resolves directly
// (default, conceal and the markup.* scopes) plus the tree-sitter highlight
// groups used for fenced code blocks and diffs.
function buildStyles(sem: SemanticTheme): Record<string, StyleDefinitionInput> {
  return {
    default: { fg: sem.markdown.text },
    conceal: { fg: sem.markdown.horizontalRule },
    text: { fg: sem.markdown.text },
    "markup.heading": { fg: sem.markdown.heading, bold: true },
    "markup.strong": { fg: sem.markdown.strong, bold: true },
    "markup.italic": { fg: sem.markdown.emph, italic: true },
    "markup.strikethrough": { fg: sem.syntax.punctuation, dim: true },
    "markup.raw": { fg: sem.markdown.code },
    "markup.quote": { fg: sem.markdown.blockQuote },
    "markup.list": { fg: sem.markdown.listItem },
    "markup.list.enumeration": { fg: sem.markdown.listEnumeration },
    "markup.link": { fg: sem.markdown.link },
    "markup.link.label": { fg: sem.markdown.linkText },
    "markup.link.url": { fg: sem.markdown.link },
    "string.special.url": { fg: sem.markdown.link },
    comment: { fg: sem.syntax.comment, italic: true },
    keyword: { fg: sem.syntax.keyword },
    string: { fg: sem.syntax.string },
    number: { fg: sem.syntax.number },
    boolean: { fg: sem.syntax.number },
    constant: { fg: sem.syntax.number },
    function: { fg: sem.syntax.function },
    type: { fg: sem.syntax.type },
    variable: { fg: sem.syntax.variable },
    punctuation: { fg: sem.syntax.punctuation },
    operator: { fg: sem.syntax.operator },
  }
}

let cachedStyle: SyntaxStyle | undefined
let cachedKey = ""

function destroyStyle(style: SyntaxStyle | undefined): void {
  if (!style) return
  try {
    style.destroy()
  } catch {
    // Native style may already be gone.
  }
}

// Cached by active theme identity + derived semantic colours so switching
// themes rebuilds the native style and destroys the previous one.
export function getSyntaxStyle(): SyntaxStyle {
  const sem = getSemanticTheme()
  const key = JSON.stringify({
    theme: activeThemeName(),
    syntax: sem.syntax,
    markdown: sem.markdown,
  })
  if (cachedStyle && cachedKey === key) return cachedStyle
  let next: SyntaxStyle
  try {
    next = SyntaxStyle.fromStyles(buildStyles(sem))
  } catch {
    // The native render lib can only register styles once the renderer is up.
    if (cachedStyle) return cachedStyle
    throw new Error("SyntaxStyle unavailable before renderer start")
  }
  destroyStyle(cachedStyle)
  cachedStyle = next
  cachedKey = key
  return next
}

// Best-effort filetype from a path, for native code/diff highlighting.
export function filetypeForPath(path: string | undefined): string | undefined {
  if (!path) return undefined
  const base = path.split(/[\\/]/).pop() ?? ""
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return undefined
  return base.slice(dot + 1).toLowerCase()
}
