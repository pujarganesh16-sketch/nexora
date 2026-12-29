import { beforeEach, describe, expect, it } from "vitest"
import {
  EXECUTION_STORAGE_KEY,
  WORKFLOW_STORAGE_KEY,
  isWorkflow,
  loadExecutions,
  loadWorkflows,
  saveExecutions,
  saveWorkflows,
} from "./persistence"
import type { Workflow } from "./types"

const workflow: Workflow = {
  id: "workflow-1",
  name: "Test workflow",
  description: "",
  enabled: true,
  trigger: "Task created",
  conditionLogic: "AND",
  conditions: [],
  actions: [{ id: "action-1", type: "Record workflow execution" }],
  createdAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
  version: 1,
}

describe("workflow persistence", () => {
  beforeEach(() => window.localStorage.clear())

  it("validates versioned workflow records", () => {
    expect(isWorkflow(workflow)).toBe(true)
    expect(isWorkflow({ ...workflow, version: 2 })).toBe(true)
    expect(isWorkflow({ ...workflow, version: 0 })).toBe(false)
  })

  it("saves and loads workflows", () => {
    expect(saveWorkflows([workflow])).toBe(true)
    expect(loadWorkflows()).toEqual([workflow])
  })

  it("handles malformed workflow storage safely", () => {
    window.localStorage.setItem(WORKFLOW_STORAGE_KEY, "{bad")
    expect(loadWorkflows()).toEqual([])
  })

  it("persists execution history", () => {
    const execution = {
      id: "execution-1",
      workflowId: workflow.id,
      workflowName: workflow.name,
      status: "Success" as const,
      startedAt: "2026-12-25T00:00:00.000Z",
      detail: "Completed",
      eventKey: "manual-1",
    }
    expect(saveExecutions([execution])).toBe(true)
    expect(loadExecutions()).toEqual([execution])
    expect(window.localStorage.getItem(EXECUTION_STORAGE_KEY)).not.toBeNull()
  })
})
