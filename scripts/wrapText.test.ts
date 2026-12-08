import { wrapText } from "../src/wrapText"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}

const lines = (s: string) => s.split("\n")
const allWithin = (s: string, w: number) => lines(s).every((line) => [...line].length <= w)

check("short line is unchanged", wrapText("hello world", 20) === "hello world")
check("empty text is unchanged", wrapText("", 20) === "")
check("non-positive width is a no-op", wrapText("hello world", 0) === "hello world")
check("preserves blank lines", wrapText("a\n\nb", 10) === "a\n\nb")

const wrapped = wrapText("the quick brown fox jumps over the lazy dog", 16)
check("long line wraps to the width", lines(wrapped).length > 1 && allWithin(wrapped, 16), JSON.stringify(wrapped))
check("wrapping does not lose words", wrapped.replace(/\n/g, " ") === "the quick brown fox jumps over the lazy dog")

const token = "x".repeat(50)
const broken = wrapText(token, 10)
check("unbreakable token is hard-broken", lines(broken).every((l) => l.length <= 10) && broken.replace(/\n/g, "") === token)

const mixed = "prefix " + "y".repeat(40) + " suffix"
check("long token between words wraps cleanly", allWithin(wrapText(mixed, 12), 12))

const indented = "  indented start of a long line that needs wrapping eventually"
check("indentation is preserved on wrapped lines", lines(wrapText(indented, 15))[0].startsWith("  "))

const exact = "a".repeat(20)
check("line equal to width is unchanged", wrapText(exact, 20) === exact)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
