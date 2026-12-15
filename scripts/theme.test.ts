import {
  addCustomTheme,
  activeThemeName,
  deriveSemanticTheme,
  getSemanticTheme,
  getTheme,
  mixHex,
  nextTheme,
  setCurrentTheme,
  themeNames,
  THEMES,
  THEME_ROLES,
  THEME_ROLE_LABELS,
  BUILTIN_THEME_NAMES,
  type Theme,
} from "../src/theme"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

check("default theme is onyx", activeThemeName() === "onyx")
check("getTheme returns onyx panelBg", getTheme().panelBg === THEMES.onyx.panelBg)
check("names include builtins", themeNames().includes("glacier") && themeNames().includes("nocturne"))
check(
  "names include the new palettes",
  ["ember", "blossom", "daylight", "grid", "afterglow"].every((name) => themeNames().includes(name)),
)

check("switch to glacier", setCurrentTheme("glacier") === true && activeThemeName() === "glacier")
check("getTheme reflects glacier", getTheme().panelBg === THEMES.glacier.panelBg)
check("unknown theme refused", setCurrentTheme("does-not-exist") === false)

const before = activeThemeName()
const after = nextTheme()
check("nextTheme moves and applies", after !== before && activeThemeName() === after)

const palette = { ...THEMES.onyx, accent: "#123456", panelBg: "#010203" }
check("addCustomTheme succeeds", addCustomTheme("test-custom", palette) === true)
check("custom appears in names", themeNames().includes("test-custom"))
check("cannot switch to seed onyx? no—custom works", setCurrentTheme("test-custom") === true)
check("custom palette applied", getTheme().accent === "#123456" && getTheme().panelBg === "#010203")
check("duplicate custom refused", addCustomTheme("test-custom", palette) === false)
check("empty name refused", addCustomTheme("   ", palette) === false)

const hex = /^#[0-9a-f]{6}$/i
check(
  "every builtin defines a valid background",
  BUILTIN_THEME_NAMES.every((name) => hex.test(THEMES[name].background ?? "")),
)
check(
  "background gives depth over panelBg",
  BUILTIN_THEME_NAMES.every((name) => THEMES[name].background !== THEMES[name].panelBg),
)
check("background is an editable role", THEME_ROLES.includes("background"))
check(
  "background labels are distinct",
  THEME_ROLE_LABELS.background !== THEME_ROLE_LABELS.panelBg,
)

// mixHex: basic midpoints, endpoints, clamping, short/alpha forms, fallback.
check("mixHex midpoint", mixHex("#000000", "#ffffff", 0.5) === "#808080")
check("mixHex endpoint 0", mixHex("#123456", "#abcdef", 0) === "#123456")
check("mixHex endpoint 1", mixHex("#123456", "#abcdef", 1) === "#abcdef")
check("mixHex clamps below 0", mixHex("#123456", "#abcdef", -0.5) === "#123456")
check("mixHex clamps above 1", mixHex("#123456", "#abcdef", 2) === "#abcdef")
check("mixHex short hex", mixHex("#fff", "#000", 0.5) === "#808080")
check("mixHex ignores alpha", mixHex("#ff0000ff", "#0000ff00", 0.5) === "#800080")
check("mixHex non-hex returns a", mixHex("not-a-colour", "#ffffff", 0.5) === "not-a-colour")

// Derivation from an old 16-role palette produces every semantic field as hex.
const oldShapePalette: Theme = {
  text: "#ffffff",
  body: "#cccccc",
  dim: "#888888",
  good: "#00ff00",
  warn: "#ffaa00",
  bad: "#ff0000",
  track: "#444444",
  accent: "#ffcc00",
  blue: "#0000ff",
  tool: "#cc00cc",
  build: "#ffcc00",
  plan: "#00cccc",
  meter: "#cc00cc",
  background: "#000000",
  panelBg: "#111111",
  panelBorder: "#333333",
}
const derived = deriveSemanticTheme(oldShapePalette)
const semanticStrings = (s: typeof derived): string[] => [
  s.text,
  s.muted,
  s.faint,
  s.background,
  s.raised,
  s.raisedHigh,
  s.border,
  s.selectionBg,
  s.selectionFg,
  s.accent,
  s.success,
  s.warning,
  s.error,
  s.info,
  ...Object.values(s.syntax),
  ...Object.values(s.markdown),
  ...Object.values(s.diff),
]
const semanticFields = semanticStrings(derived)
check(
  "deriveSemanticTheme yields all fields as #rrggbb",
  semanticFields.length === 14 + 9 + 11 + 10 &&
    semanticFields.every((value) => /^#[0-9a-f]{6}$/.test(value)),
  `${semanticFields.length} fields`,
)

// Backwards compatibility: old-shaped palettes only carry the 16 Theme roles.
check(
  "old-shape palette stays accepted",
  addCustomTheme("old-shape", oldShapePalette) === true &&
    setCurrentTheme("old-shape") === true &&
    getTheme().accent === "#ffcc00",
)

// Onyx derived ordering: faint lies strictly between dim and background.
setCurrentTheme("onyx")
const onyxSemantic = deriveSemanticTheme(THEMES.onyx)
const channels = (h: string) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
]
const dimC = channels(THEMES.onyx.dim)
const bgC = channels(THEMES.onyx.background)
const faintC = channels(onyxSemantic.faint)
check(
  "onyx faint is between dim and background",
  faintC.every((v, i) => v >= Math.min(dimC[i], bgC[i]) && v <= Math.max(dimC[i], bgC[i])) &&
    onyxSemantic.faint !== THEMES.onyx.dim &&
    onyxSemantic.faint !== THEMES.onyx.background,
  onyxSemantic.faint,
)
check(
  "onyx selectionBg differs from accent",
  onyxSemantic.selectionBg !== onyxSemantic.accent &&
    /^#[0-9a-f]{6}$/.test(onyxSemantic.selectionBg),
  onyxSemantic.selectionBg,
)
const reactiveOnyx = getSemanticTheme()
check(
  "getSemanticTheme reflects onyx",
  reactiveOnyx.text === THEMES.onyx.text &&
    reactiveOnyx.background === THEMES.onyx.background &&
    reactiveOnyx.accent === THEMES.onyx.accent &&
    reactiveOnyx.syntax.keyword === THEMES.onyx.tool &&
    reactiveOnyx.faint === onyxSemantic.faint,
)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
