import type { CliRenderer } from "@opentui/core"
import { resetHistory } from "./agent"
import { shutdownMcp } from "./mcp"
import { flushSession } from "./sessions"
import { resetSession } from "./store"

let exiting = false

// Save the session snapshot, then zeroise the in-memory transcript and tear
// the terminal down. The snapshot is the only thing that persists.
export function secureExit(renderer: CliRenderer | undefined, code = 0): never {
  if (exiting) process.exit(code)
  exiting = true
  try {
    flushSession()
  } catch {
    // ignore
  }
  try {
    resetHistory()
    resetSession()
  } catch {
    // ignore
  }
  try {
    shutdownMcp()
  } catch {
    // ignore
  }
  try {
    renderer?.destroy()
  } catch {
    // ignore
  }
  // Belt-and-braces: after leaving the alternate screen, clear the visible
  // screen and the scrollback so no part of the session lingers in the terminal.
  try {
    process.stdout.write("\u001b[2J\u001b[3J\u001b[H")
  } catch {
    // ignore
  }
  process.exit(code)
}

export function installLifecycle(renderer: CliRenderer): void {
  process.on("SIGINT", () => secureExit(renderer, 130))
  process.on("SIGTERM", () => secureExit(renderer, 143))
  process.on("SIGHUP", () => secureExit(renderer, 129))
  process.on("uncaughtException", (err) => {
    try {
      process.stderr.write(`rokaru: uncaught ${err?.stack ?? String(err)}\n`)
    } catch {
      // ignore
    }
    secureExit(renderer, 1)
  })
  process.on("unhandledRejection", (reason) => {
    try {
      process.stderr.write(`rokaru: unhandled rejection ${String(reason)}\n`)
    } catch {
      // ignore
    }
    secureExit(renderer, 1)
  })
  process.on("exit", () => {
    try {
      flushSession()
      shutdownMcp()
      resetHistory()
      resetSession()
    } catch {
      // ignore
    }
  })
}
