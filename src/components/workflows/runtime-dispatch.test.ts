import { beforeEach, describe, expect, it, vi } from "vitest"

const runtimeState = vi.hoisted(() => ({
  backendConfigured: false,
  dispatchToCloud: vi.fn(),
}))

vi.mock("@/lib/backend/client", () =>
  Object.defineProperty({}, "backendConfigured", {
    get: () => runtimeState.backendConfigured,
  }),
)

vi.mock("@/lib/backend/workflowAutomation", () => ({
  dispatchWorkflowEventToCloud: runtimeState.dispatchToCloud,
}))

import { dispatchWorkflowEvent, WORKFLOW_EVENT } from "./runtime"

const event = {
  key: "task.created:task-1",
  trigger: "Task created" as const,
  data: { taskId: "task-1" },
}

beforeEach(() => {
  runtimeState.backendConfigured = false
  runtimeState.dispatchToCloud.mockReset()
})

describe("workflow event dispatch mode", () => {
  it("uses only the local event bus while backend mode is disabled", async () => {
    const listener = vi.fn()
    window.addEventListener(WORKFLOW_EVENT, listener)
    await dispatchWorkflowEvent(event)
    window.removeEventListener(WORKFLOW_EVENT, listener)

    expect(listener).toHaveBeenCalledOnce()
    expect(runtimeState.dispatchToCloud).not.toHaveBeenCalled()
  })

  it("uses only the cloud dispatcher while backend mode is enabled", async () => {
    runtimeState.backendConfigured = true
    const listener = vi.fn()
    window.addEventListener(WORKFLOW_EVENT, listener)
    await dispatchWorkflowEvent(event, "organization-1")
    window.removeEventListener(WORKFLOW_EVENT, listener)

    expect(runtimeState.dispatchToCloud).toHaveBeenCalledOnce()
    expect(runtimeState.dispatchToCloud).toHaveBeenCalledWith("organization-1", event)
    expect(listener).not.toHaveBeenCalled()
  })

  it("does not fall back to local execution when cloud organization context is missing", async () => {
    runtimeState.backendConfigured = true
    const listener = vi.fn()
    window.addEventListener(WORKFLOW_EVENT, listener)
    await expect(dispatchWorkflowEvent(event)).rejects.toThrow("active organization")
    window.removeEventListener(WORKFLOW_EVENT, listener)

    expect(runtimeState.dispatchToCloud).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
  })
})
