import { createSecureId } from "@/lib/secure-id"
import { triggers } from "./types"
import type { Workflow, WorkflowExecution } from "./types"

export const WORKFLOW_STORAGE_KEY = "nexora.workflows.v1"
export const EXECUTION_STORAGE_KEY = "nexora.workflow-executions.v1"

export function isWorkflow(value: unknown): value is Workflow {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    typeof item.description === "string" &&
    typeof item.enabled === "boolean" &&
    triggers.includes(item.trigger as (typeof triggers)[number]) &&
    (item.conditionLogic === "AND" || item.conditionLogic === "OR") &&
    Array.isArray(item.conditions) &&
    Array.isArray(item.actions) &&
    typeof item.createdAt === "string" &&
    typeof item.updatedAt === "string" &&
    typeof item.version === "number" &&
    Number.isInteger(item.version) &&
    item.version > 0
  )
}

export function loadWorkflows(): Workflow[] {
  try {
    const raw = window.localStorage.getItem(WORKFLOW_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isWorkflow) : []
  } catch {
    return []
  }
}

export function saveWorkflows(workflows: Workflow[]) {
  try {
    window.localStorage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify(workflows))
    return true
  } catch {
    return false
  }
}

export function loadExecutions(): WorkflowExecution[] {
  try {
    const raw = window.localStorage.getItem(EXECUTION_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as WorkflowExecution[]) : []
  } catch {
    return []
  }
}

export function saveExecutions(executions: WorkflowExecution[]) {
  try {
    window.localStorage.setItem(EXECUTION_STORAGE_KEY, JSON.stringify(executions))
    return true
  } catch {
    return false
  }
}

export function createId(prefix: string) {
  return createSecureId(prefix)
}
