// Tool output and crash dumps can contain raw terminal control bytes — escape
// sequences, NULs and other C0 controls. Rendering those into the text buffer
// corrupts glyph-width maths in the native renderer (OpenTUI crashes with a
// glyph at column -1), so strip them before anything reaches the store or a
// saved transcript. Printable text, newlines and tabs are preserved.

// Carriage return, vertical tab and form feed are line breaks in terminal
// output. Normalise them to plain newlines instead of deleting them: progress
// and overwrite output (`\r`, `\v`, `\f`) would otherwise collapse into one
// mashed line once the control bytes are stripped.
const LINE_BREAKS = /\r\n?|[\u000b\u000c]/g

// CSI: ESC [ params intermediates final
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g
// OSC: ESC ] ... (BEL | ST)
const OSC = /\u001b\][\s\S]*?(?:\u0007|\u001b\\)/g
// Any other two-byte escape (ESC followed by one byte in 0x40-0x5f).
const ESC = /\u001b[@-_]/g
// C0 controls except tab (0x09) and line feed (0x0a); also DEL (0x7f).
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g

export function sanitizeTerminalText(text: string): string {
  if (text.length === 0) return text
  return text.replace(LINE_BREAKS, "\n").replace(OSC, "").replace(CSI, "").replace(ESC, "").replace(CONTROL, "")
}
