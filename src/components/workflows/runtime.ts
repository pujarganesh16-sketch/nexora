import { executeActions, matchesWorkflow } from "./engine"
import { createId, loadExecutions, loadWorkflows, saveExecutions } from "./persistence"
import type { Action, Workflow, WorkflowEvent, WorkflowExecution } from "./types"
import { backendConfigured } from "@/lib/backend/client"
import { dispatchWorkflowEventToCloud } from "@/lib/backend/workflowAutomation"

export const WORKFLOW_EVENT = "nexora:workflow-event"

const TASKS_KEY = "nexora.tasks.v1"
const NOTIFICATIONS_KEY = "nexora.notifications.v1"

type StoredRecord = Record<string, unknown>

function readStoredArray(key: string): unknown[] {
  const raw = window.localStorage.getItem(key)
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error(`Stored value for ${key} is not an array.`)
  return parsed
}

function writeStoredArray(key: string, value: unknown[]): void {
  window.localStorage.setItem(key, JSON.stringify(value))
}

function createTask(workflow: Workflow, action: Extract<Action, { type: "Create task" }>): void {
  const now = new Date().toISOString()
  const tasks = readStoredArray(TASKS_KEY)
  tasks.push({
    id: createId("task"),
    title: action.title,
    description: "Created by workflow",
    priority: action.priority,
    status: "To Do",
    assignee: action.assignee,
    dueDate: "",
    customerId: "",
    createdAt: now,
    updatedAt: now,
    activity: [
      {
        id: createId("activity"),
        type: "Created",
        detail: `Created by ${workflow.name}`,
        createdAt: now,
      },
    ],
  })
  writeStoredArray(TASKS_KEY, tasks)
}

function updateTaskStatus(
  action: Extract<Action, { type: "Update task status" }>,
  event: WorkflowEvent,
): void {
  const taskId = event.data.taskId
  if (typeof taskId !== "string" || taskId.trim() === "") {
    throw new Error("Workflow event does not contain a valid task ID.")
  }

  const tasks = readStoredArray(TASKS_KEY)
  const updated = tasks.map((task) => {
    if (!task || typeof task !== "object" || Array.isArray(task)) return task
    const item = task as StoredRecord
    return item.id === taskId
      ? { ...item, status: action.status, updatedAt: new Date().toISOString() }
      : item
  })
  writeStoredArray(TASKS_KEY, updated)
}

function createNotification(action: Extract<Action, { type: "Create in-app notification" }>): void {
  const notifications = readStoredArray(NOTIFICATIONS_KEY)
  notifications.unshift({
    id: createId("notification"),
    title: action.title,
    message: action.message,
    createdAt: new Date().toISOString(),
    read: false,
  })
  writeStoredArray(NOTIFICATIONS_KEY, notifications)
}

function applyAction(workflow: Workflow, action: Action, event: WorkflowEvent): void {
  switch (action.type) {
    case "Create task":
      createTask(workflow, action)
      return
    case "Update task status":
      updateTaskStatus(action, event)
      return
    case "Create in-app notification":
      createNotification(action)
      return
    case "Record workflow execution":
      return
  }
}

function applyActions(workflow: Workflow, event: WorkflowEvent): void {
  for (const action of workflow.actions) applyAction(workflow, action, event)
}

function recordExecution(
  workflow: Workflow,
  status: "Success" | "Failure",
  detail: string,
  eventKey: string,
): void {
  const execution: WorkflowExecution = {
    id: createId("execution"),
    workflowId: workflow.id,
    workflowName: workflow.name,
    status,
    startedAt: new Date().toISOString(),
    detail,
    eventKey,
  }
  saveExecutions([execution, ...loadExecutions()].slice(0, 200))
}

function processMatchingWorkflow(workflow: Workflow, event: WorkflowEvent): void {
  if (!matchesWorkflow(workflow, event)) return
  const result = executeActions(workflow, event)
  if (result.skipped) return

  try {
    applyActions(workflow, event)
    recordExecution(workflow, "Success", `Executed ${result.actions.length} action(s).`, event.key)
  } catch {
    recordExecution(workflow, "Failure", "One or more actions could not be applied.", event.key)
  }
}

export function processWorkflowEvent(event: WorkflowEvent): void {
  for (const workflow of loadWorkflows()) processMatchingWorkflow(workflow, event)
}

export async function dispatchWorkflowEvent(
  event: WorkflowEvent,
  organizationId?: string | null,
): Promise<void> {
  if (backendConfigured) {
    if (!organizationId) throw new Error("An active organization is required for cloud workflows.")
    await dispatchWorkflowEventToCloud(organizationId, event)
    return
  }
  window.dispatchEvent(new CustomEvent<WorkflowEvent>(WORKFLOW_EVENT, { detail: event }))
}
