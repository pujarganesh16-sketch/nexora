import type { Action, Condition, Workflow, WorkflowEvent } from "./types"

const processedEvents = new Set<string>()

function comparableString(value: unknown): string | null {
  if (typeof value === "string") return value.toLowerCase()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value === "boolean") return value ? "true" : "false"
  return null
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value !== "string" || value.trim() === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function matchesCondition(condition: Condition, event: WorkflowEvent): boolean {
  const value = event.data[condition.field]
  if (value === undefined || value === null) return false

  if (condition.operator === "greaterThan" || condition.operator === "lessThan") {
    const actual = finiteNumber(value)
    const expected = finiteNumber(condition.value)
    if (actual === null || expected === null) return false
    return condition.operator === "greaterThan" ? actual > expected : actual < expected
  }

  const actual = comparableString(value)
  if (actual === null) return false
  const expected = condition.value.toLowerCase()

  switch (condition.operator) {
    case "is":
      return actual === expected
    case "isNot":
      return actual !== expected
    case "contains":
      return actual.includes(expected)
    default:
      return false
  }
}

export function matchesWorkflow(workflow: Workflow, event: WorkflowEvent): boolean {
  if (!workflow.enabled || workflow.trigger !== event.trigger) return false
  if (workflow.conditions.length === 0) return true
  const results = workflow.conditions.map((condition) => matchesCondition(condition, event))
  return workflow.conditionLogic === "AND" ? results.every(Boolean) : results.some(Boolean)
}

export function executeActions(workflow: Workflow, event: WorkflowEvent) {
  const eventKey = `${workflow.id}:${event.key}`
  if (processedEvents.has(eventKey)) return { skipped: true, actions: [] as Action[] }
  processedEvents.add(eventKey)
  return { skipped: false, actions: workflow.actions }
}

export function resetProcessedEvents() {
  processedEvents.clear()
}
