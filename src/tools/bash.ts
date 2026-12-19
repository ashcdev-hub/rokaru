import { spawn } from "node:child_process"
import { buildSandboxProfile } from "../sandbox"
import { sanitizeTerminalText } from "../sanitize"
import { fileCache } from "./cache"
import type { ToolDef } from "./types"

const DEFAULT_TIMEOUT_MS = 120_000
const MAX_OUTPUT_CHARS = 30_000

// Scrubbed environment for sandboxed commands. With network enabled, the
// ssh-agent socket is also passed through so SSH remotes authenticate via
// the agent (keys themselves stay in the agent/Keychain; ~/.ssh is never
// handed to the sandbox). HTTPS credential helpers read the Keychain
// directly and need no env.
export function bashSandboxEnv(network = false): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TERM", "SHELL", "USER"]) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  if (network && process.env.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK
  env.PAGER = "cat"
  env.GIT_PAGER = "cat"
  env.GIT_TERMINAL_PROMPT = "0"
  return env
}

export const bashTool: ToolDef = {
  name: "bash",
  description:
    "Run a shell command in the workspace. Writes are limited to the workspace and temp directories. The network is off unless the user enabled it for this session (/net); networked commands always ask for approval first.",
  destructive: true,
  parameters: {
    type: "object",
    properties: { command: { type: "string", description: "Shell command to run" } },
    required: ["command"],
  },
  async run(args, ctx) {
    const command = String(args?.command ?? "")
    if (command.trim().length === 0) throw new Error("empty command")
    const network = ctx.network === true
    const profile = buildSandboxProfile(ctx.workspace, ctx.extraWritePaths, { network })

    return await new Promise<string>((resolvePromise, rejectPromise) => {
      const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, "/bin/zsh", "-c", command], {
        cwd: ctx.workspace,
        env: bashSandboxEnv(network),
        signal: ctx.signal,
      })

      let stdout = ""
      let stderr = ""
      const timer = setTimeout(() => child.kill("SIGKILL"), DEFAULT_TIMEOUT_MS)

      child.stdout.on("data", (chunk) => {
        const text = sanitizeTerminalText(chunk.toString())
        stdout += text
        ctx.onOutput?.(text)
      })
      child.stderr.on("data", (chunk) => {
        const text = sanitizeTerminalText(chunk.toString())
        stderr += text
        ctx.onOutput?.(text)
      })
      child.on("error", (err) => {
        clearTimeout(timer)
        rejectPromise(err)
      })
      child.on("close", (code) => {
        clearTimeout(timer)
        fileCache.clear()
        const combined = [stdout.trimEnd(), stderr.trimEnd() ? `[stderr]\n${stderr.trimEnd()}` : ""]
          .filter(Boolean)
          .join("\n")
        const body =
          combined.length > MAX_OUTPUT_CHARS ? `${combined.slice(0, MAX_OUTPUT_CHARS)}\n… truncated` : combined
        resolvePromise(`exit ${code}\n${body || "(no output)"}`)
      })
    })
  },
}
