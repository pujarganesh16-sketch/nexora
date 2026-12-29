export const ALLOWED_WORKFLOW_ACTION_TYPES = [
  "Create task",
  "Update task status",
  "Create in-app notification",
  "Record workflow execution",
] as const

export type AllowedWorkflowActionType = (typeof ALLOWED_WORKFLOW_ACTION_TYPES)[number]

export type WorkflowRuntimeStatus =
  "queued" | "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled"

const transitions: Record<WorkflowRuntimeStatus, readonly WorkflowRuntimeStatus[]> = {
  queued: ["running", "cancelled", "awaiting_approval"],
  running: ["succeeded", "failed", "cancelled", "awaiting_approval"],
  awaiting_approval: ["queued", "cancelled"],
  succeeded: [],
  failed: [],
  cancelled: [],
}

export function canTransitionWorkflowStatus(
  from: WorkflowRuntimeStatus,
  to: WorkflowRuntimeStatus,
): boolean {
  return transitions[from].includes(to)
}

export function isAllowedWorkflowActionType(value: unknown): value is AllowedWorkflowActionType {
  return (
    typeof value === "string" &&
    (ALLOWED_WORKFLOW_ACTION_TYPES as readonly string[]).includes(value)
  )
}

export function retryDelayMs(attemptCount: number): number {
  const safeAttempt = Math.max(0, Math.floor(attemptCount))
  return Math.min(60 * 60 * 1000, 30_000 * 2 ** safeAttempt)
}
