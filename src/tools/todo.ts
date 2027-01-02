import * as store from "../store"
import type { ToolDef } from "./types"
import { sanitizeTerminalText } from "../sanitize"

const statuses = ["pending", "in_progress", "completed", "blocked", "failed"]

export function taskList(raw: unknown): store.TodoItem[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(item => typeof item?.content === "string").map(item => ({
    content: sanitizeTerminalText(item.content).replace(/\s+/g, " ").trim(),
    status: statuses.includes(item.status) ? item.status : "pending",
    ...(Number.isSafeInteger(item.done) && Number.isSafeInteger(item.total) && item.done >= 0 && item.done <= item.total && item.total > 0
      ? { done: item.done, total: item.total } : {}),
  }))
}

export const todoWriteTool: ToolDef = {
  name: "todo_write",
  description:
    "Replace the full task list for substantial work. Use short labels. Update status as work progresses; provide done and total only for countable subtasks.",
  destructive: false,
  parameters: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        description: "The full task list, in order",
        items: {
          type: "object",
          properties: {
            content: { type: "string", description: "What needs doing" },
            status: { type: "string", enum: statuses },
            done: { type: "integer", minimum: 0 },
            total: { type: "integer", minimum: 1 },
          },
          required: ["content", "status"],
        },
      },
    },
    required: ["todos"],
  },
  async run(args) {
    const list = taskList(args?.todos)
    store.setTodos(list)
    if (list.length === 0) return "(no todos)"
    return list
      .map((item) => `- [${item.status === "completed" ? "x" : item.status === "in_progress" ? ">" : " "}] ${item.content}`)
      .join("\n")
  },
}
