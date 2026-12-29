import type { Task, TaskStatus } from "@/components/tasks/types"
import type { WorkflowEvent } from "./types"

type TaskEventSource = Pick<Task, "id" | "priority" | "status" | "assignee" | "customerId">

function taskIdForEvent(taskId: string, backendMode: boolean): string {
  const normalized = taskId.trim()
  if (!normalized) throw new Error("Workflow event requires a task ID.")
  if (
    backendMode &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)
  ) {
    throw new Error("Cloud workflow events require a Supabase task UUID.")
  }
  return normalized
}

function taskData(task: TaskEventSource, taskId: string, status: TaskStatus = task.status) {
  return {
    taskId,
    taskPriority: task.priority,
    taskStatus: status,
    taskAssignee: task.assignee,
    customerAssociation: task.customerId ? "Associated" : "Unassociated",
  }
}

export function taskCreatedEvent(
  task: TaskEventSource,
  taskId = task.id,
  backendMode = false,
): WorkflowEvent {
  const stableTaskId = taskIdForEvent(taskId, backendMode)
  return {
    key: `task.created:${stableTaskId}`,
    trigger: "Task created",
    data: taskData(task, stableTaskId),
  }
}

export function taskStatusChangedEvent(
  task: TaskEventSource,
  status: TaskStatus,
  updatedAt: string,
  taskId = task.id,
  backendMode = false,
): WorkflowEvent {
  const stableTaskId = taskIdForEvent(taskId, backendMode)
  if (!updatedAt.trim()) throw new Error("Task status event requires an update timestamp.")
  return {
    key: `task.status:${stableTaskId}:${updatedAt}`,
    trigger: "Task status changed",
    data: taskData(task, stableTaskId, status),
  }
}

export function taskOverdueEvent(
  task: TaskEventSource & Pick<Task, "dueDate">,
  taskId = task.id,
  backendMode = false,
): WorkflowEvent {
  const stableTaskId = taskIdForEvent(taskId, backendMode)
  return {
    key: `task.overdue:${stableTaskId}:${task.dueDate}`,
    trigger: "Task overdue",
    data: taskData(task, stableTaskId),
  }
}

export function invoiceCreatedEvent(input: {
  invoiceId: string
  status: string
  amount: number
  customerAssociated: boolean
}): WorkflowEvent {
  return {
    key: `invoice.created:${input.invoiceId}`,
    trigger: "Invoice created",
    data: {
      invoiceStatus: input.status,
      invoiceAmount: input.amount,
      customerAssociation: input.customerAssociated ? "Associated" : "Unassociated",
    },
  }
}

export function invoiceStatusChangedEvent(input: {
  invoiceId: string
  status: string
  amount: number
  customerAssociated: boolean
  updatedAt: string
}): WorkflowEvent {
  return {
    key: `invoice.status:${input.invoiceId}:${input.updatedAt}`,
    trigger: "Invoice status changed",
    data: {
      invoiceStatus: input.status,
      invoiceAmount: input.amount,
      customerAssociation: input.customerAssociated ? "Associated" : "Unassociated",
    },
  }
}
