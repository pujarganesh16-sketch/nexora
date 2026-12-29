import { describe, expect, it } from "vitest"
import { executeActions, matchesCondition, matchesWorkflow, resetProcessedEvents } from "./engine"
import type { Workflow, WorkflowEvent } from "./types"

const workflow: Workflow = {
  id: "workflow-1",
  name: "High priority task",
  description: "",
  enabled: true,
  trigger: "Task created",
  conditionLogic: "AND",
  conditions: [{ id: "c1", field: "taskPriority", operator: "is", value: "Urgent" }],
  actions: [{ id: "a1", type: "Record workflow execution" }],
  createdAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
  version: 1,
}

describe("workflow engine", () => {
  it("matches conditions", () => {
    const event: WorkflowEvent = {
      key: "task-1",
      trigger: "Task created",
      data: { taskPriority: "Urgent" },
    }
    expect(matchesCondition(workflow.conditions[0], event)).toBe(true)
    expect(matchesWorkflow(workflow, event)).toBe(true)
  })

  it("prevents duplicate event processing", () => {
    resetProcessedEvents()
    const event: WorkflowEvent = { key: "task-1", trigger: "Task created", data: {} }
    expect(executeActions(workflow, event).skipped).toBe(false)
    expect(executeActions(workflow, event).skipped).toBe(true)
  })

  it("avoids matching disabled workflows", () => {
    expect(
      matchesWorkflow(
        { ...workflow, enabled: false },
        { key: "1", trigger: "Task created", data: { taskPriority: "Urgent" } },
      ),
    ).toBe(false)
  })
})
