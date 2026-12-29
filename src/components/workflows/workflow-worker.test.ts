import { describe, expect, it } from "vitest"
import {
  executeWorkflowAction,
  PermanentWorkflowError,
  processWorkflowBatch,
  type ClaimedAction,
  type WorkflowAdminClient,
} from "../../../supabase/functions/workflow-worker/worker"

function job(overrides: Partial<ClaimedAction> = {}): ClaimedAction {
  return {
    organization_id: "11111111-1111-4111-8111-111111111111",
    execution_id: "22222222-2222-4222-8222-222222222222",
    action_id: "33333333-3333-4333-8333-333333333333",
    action_type: "Create task",
    action_input: { title: "Follow up", priority: "High", status: "To Do" },
    trigger_event: { key: "task-created", trigger: "Task created", data: {} },
    idempotency_key: "execution:0",
    lease_token: "44444444-4444-4444-8444-444444444444",
    ...overrides,
  }
}

describe("workflow worker action contracts", () => {
  it("normalizes create-task priority and status", async () => {
    const calls: Array<{ name: string; args?: Record<string, unknown> }> = []
    const admin: WorkflowAdminClient = {
      rpc: async (name, args) => {
        calls.push({ name, args })
        return { data: "55555555-5555-4555-8555-555555555555", error: null }
      },
    }
    await executeWorkflowAction(admin, job())
    expect(calls[0]).toMatchObject({
      name: "workflow_create_task",
      args: { p_priority: "high", p_status: "todo" },
    })
  })

  it("rejects invalid priorities", async () => {
    await expect(
      executeWorkflowAction(
        { rpc: async () => ({ data: null, error: null }) },
        job({ action_input: { title: "Task", priority: "critical", status: "todo" } }),
      ),
    ).rejects.toBeInstanceOf(PermanentWorkflowError)
  })

  it("requires trigger taskId for status updates", async () => {
    await expect(
      executeWorkflowAction(
        { rpc: async () => ({ data: null, error: null }) },
        job({
          action_type: "Update task status",
          action_input: { status: "Done" },
          trigger_event: { data: {} },
        }),
      ),
    ).rejects.toBeInstanceOf(PermanentWorkflowError)
  })

  it("treats unsupported actions as explicit permanent failures", async () => {
    await expect(
      executeWorkflowAction(
        { rpc: async () => ({ data: null, error: null }) },
        job({ action_type: "Create in-app notification" }),
      ),
    ).rejects.toBeInstanceOf(PermanentWorkflowError)
  })
})

describe("workflow worker lease fencing", () => {
  it("does not complete when renewal loses the lease", async () => {
    let claimCount = 0
    const admin: WorkflowAdminClient = {
      rpc: async (name) => {
        if (name === "claim_next_workflow_action") {
          claimCount += 1
          if (claimCount > 1) return { data: [], error: null }
          return { data: [job()], error: null }
        }
        if (name === "renew_workflow_action_lease") return { data: false, error: null }
        if (name === "complete_workflow_action") throw new Error("should not complete")
        return { data: null, error: null }
      },
    }
    const result = await processWorkflowBatch(admin, 1)
    expect(result.claimed).toBe(1)
    expect(result.completed).toBe(0)
  })

  it("checks stale completion responses", async () => {
    let claimCount = 0
    const admin: WorkflowAdminClient = {
      rpc: async (name) => {
        if (name === "claim_next_workflow_action") {
          claimCount += 1
          return claimCount === 1 ? { data: [job()], error: null } : { data: [], error: null }
        }
        if (name === "renew_workflow_action_lease") return { data: true, error: null }
        if (name === "workflow_create_task") {
          return { data: "55555555-5555-4555-8555-555555555555", error: null }
        }
        if (name === "complete_workflow_action") return { data: false, error: null }
        return { data: null, error: null }
      },
    }
    const result = await processWorkflowBatch(admin, 1)
    expect(result.completed).toBe(0)
  })
})
