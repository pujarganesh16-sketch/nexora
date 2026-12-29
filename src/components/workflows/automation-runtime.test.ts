import { describe, expect, it } from "vitest"
import {
  canTransitionWorkflowStatus,
  isAllowedWorkflowActionType,
  retryDelayMs,
} from "./automation-runtime"

describe("workflow automation runtime", () => {
  it("allows only supported state transitions", () => {
    expect(canTransitionWorkflowStatus("queued", "running")).toBe(true)
    expect(canTransitionWorkflowStatus("running", "awaiting_approval")).toBe(true)
    expect(canTransitionWorkflowStatus("awaiting_approval", "queued")).toBe(true)
    expect(canTransitionWorkflowStatus("succeeded", "running")).toBe(false)
  })

  it("restricts actions to the allowlist", () => {
    expect(isAllowedWorkflowActionType("Create task")).toBe(true)
    expect(isAllowedWorkflowActionType("DROP TABLE workflows")).toBe(false)
  })

  it("uses bounded exponential retry delays", () => {
    expect(retryDelayMs(0)).toBe(30_000)
    expect(retryDelayMs(1)).toBe(60_000)
    expect(retryDelayMs(100)).toBe(60 * 60 * 1000)
  })
})
