import { sanitizeTerminalText } from "../src/sanitize"

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  ok ? pass++ : fail++
}
const eq = (input: string, expected: string) => sanitizeTerminalText(input) === expected

check("strips mouse-enable sequences", eq("\u001b[?1002h\u001b[?1003h hello", " hello"))
check("strips window query", eq("x\u001b[14t00h", "x00h"))
check("strips SGR colour", eq("\u001b[31mred\u001b[0m", "red"))
check("strips OSC title (BEL)", eq("\u001b]0;title\u0007body", "body"))
check("strips OSC hyperlink (ST)", eq("\u001b]8;;http://x\u001b\\link", "link"))
check("strips NUL", eq("a\u0000b", "ab"))
check("strips bell and backspace", eq("a\u0007b\u0008c", "abc"))
check("drops carriage return", eq("a\r\nb", "a\nb"))
check("turns lone carriage return into a newline", eq("a\rb", "a\nb"))
check("turns progress overwrites into separate lines", eq("10%\r55%\r100%\rdone", "10%\n55%\n100%\ndone"))
check("turns vertical tab and form feed into newlines", eq("a\u000bb\u000cc", "a\nb\nc"))
check("keeps newlines and tabs", eq("a\nb\tc", "a\nb\tc"))
check("keeps plain text and emoji", eq("const x = 1 🧠", "const x = 1 🧠"))
check("strips lone ESC", eq("a\u001bb", "ab"))
check("is idempotent", sanitizeTerminalText(sanitizeTerminalText("\u001b[?1003hhi")) === "hi")

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
