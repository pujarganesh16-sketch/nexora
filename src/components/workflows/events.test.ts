import { describe, expect, it } from "vitest"
import {
  invoiceCreatedEvent,
  invoiceStatusChangedEvent,
  taskCreatedEvent,
  taskOverdueEvent,
  taskStatusChangedEvent,
} from "./events"

const backendTaskId = "11111111-1111-4111-8111-111111111111"
const localTaskId = "task-local-1"
const task = {
  id: localTaskId,
  priority: "High" as const,
  status: "To Do" as const,
  assignee: "Operations",
  customerId: "customer-1",
  dueDate: "2026-12-01",
}

describe("workflow event producers", () => {
  it("emits task creation with the resolved cloud UUID and a stable key", () => {
    const first = taskCreatedEvent(task, backendTaskId, true)
    const retry = taskCreatedEvent(task, backendTaskId, true)
    expect(first).toEqual(retry)
    expect(first).toMatchObject({
      key: `task.created:${backendTaskId}`,
      trigger: "Task created",
      data: { taskId: backendTaskId, taskPriority: "High" },
    })
    expect(() => taskCreatedEvent(task, localTaskId, true)).toThrow("Supabase task UUID")
  })

  it("keys task status and overdue events by the saved task state", () => {
    const changed = taskStatusChangedEvent(
      task,
      "Completed",
      "2026-12-29T10:00:00.000Z",
      backendTaskId,
      true,
    )
    const overdue = taskOverdueEvent(task, backendTaskId, true)
    expect(changed.key).toBe(`task.status:${backendTaskId}:2026-12-29T10:00:00.000Z`)
    expect(changed.data).toMatchObject({ taskId: backendTaskId, taskStatus: "Completed" })
    expect(overdue.key).toBe(`task.overdue:${backendTaskId}:2026-12-01`)
    expect(overdue.data).toMatchObject({ taskId: backendTaskId })
  })

  it("emits stable invoice create and status events from persisted identifiers", () => {
    const created = invoiceCreatedEvent({
      invoiceId: "invoice-1",
      status: "Sent",
      amount: 900,
      customerAssociated: true,
    })
    const changed = invoiceStatusChangedEvent({
      invoiceId: "invoice-1",
      status: "Paid",
      amount: 900,
      customerAssociated: true,
      updatedAt: "2026-12-29T10:05:00.000Z",
    })
    expect(created).toMatchObject({ key: "invoice.created:invoice-1", trigger: "Invoice created" })
    expect(changed).toMatchObject({
      key: "invoice.status:invoice-1:2026-12-29T10:05:00.000Z",
      trigger: "Invoice status changed",
      data: { invoiceStatus: "Paid", invoiceAmount: 900 },
    })
  })
})
