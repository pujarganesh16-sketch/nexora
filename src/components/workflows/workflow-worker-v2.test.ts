import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  executeWorkflowAction,
  processWorkflowBatch,
  type ClaimedWorkflowAction,
  type WorkflowAdminClient,
} from "../../../supabase/functions/workflow-worker-v2/worker"

type RpcHandler = (args: Record<string, unknown>) => unknown | Promise<unknown>

function createJob(overrides: Partial<ClaimedWorkflowAction> = {}): ClaimedWorkflowAction {
  return {
    organization_id: "11111111-1111-4111-8111-111111111111",
    execution_id: "22222222-2222-4222-8222-222222222222",
    action_id: "33333333-3333-4333-8333-333333333333",
    action_index: 0,
    action_type: "Create task",
    action_input: { title: "Follow up", priority: "High", assignee: "Operations" },
    trigger_event: { key: "task-event-1", trigger: "Task created", data: {} },
    idempotency_key: "22222222-2222-4222-8222-222222222222:0",
    lease_token: "44444444-4444-4444-8444-444444444444",
    ...overrides,
  }
}

function createAdmin(handlers: Record<string, RpcHandler>) {
  const calls: Array<{ functionName: string; args: Record<string, unknown> }> = []
  const admin: WorkflowAdminClient = {
    async rpc(functionName, args = {}) {
      calls.push({ functionName, args })
      try {
        return { data: await handlers[functionName]?.(args), error: null }
      } catch (error) {
        return { data: null, error }
      }
    },
  }
  return { admin, calls }
}

describe("workflow worker v2 action contracts", () => {
  it("creates tasks through the fenced, idempotent RPC with normalized priority", async () => {
    const { admin, calls } = createAdmin({ workflow_create_task_v2: () => ({ taskId: "task-1" }) })
    const output = await executeWorkflowAction(admin, createJob())

    expect(output).toEqual({ taskId: "task-1" })
    expect(calls[0].functionName).toBe("workflow_create_task_v2")
    expect(calls[0].args).toMatchObject({
      p_organization_id: "11111111-1111-4111-8111-111111111111",
      p_execution_id: "22222222-2222-4222-8222-222222222222",
      p_action_id: "33333333-3333-4333-8333-333333333333",
      p_lease_token: "44444444-4444-4444-8444-444444444444",
      p_idempotency_key: "22222222-2222-4222-8222-222222222222:0",
      p_priority: "high",
    })
  })

  it("resolves taskId from the trusted trigger event and normalizes task status", async () => {
    const { admin, calls } = createAdmin({
      workflow_update_task_status_v2: () => ({ status: "in_progress" }),
    })
    await executeWorkflowAction(
      admin,
      createJob({
        action_type: "Update task status",
        action_input: { status: "In Progress" },
        trigger_event: {
          key: "task-event-2",
          trigger: "Task status changed",
          data: { taskId: "55555555-5555-4555-8555-555555555555" },
        },
      }),
    )

    expect(calls[0].functionName).toBe("workflow_update_task_status_v2")
    expect(calls[0].args).toMatchObject({
      p_task_id: "55555555-5555-4555-8555-555555555555",
      p_status: "in_progress",
    })
  })

  it("prefers action taskId over action and event aliases", async () => {
    const expectedTaskId = "55555555-5555-4555-8555-555555555555"
    const { admin, calls } = createAdmin({
      workflow_update_task_status_v2: () => ({ updated: true }),
    })
    await executeWorkflowAction(
      admin,
      createJob({
        action_type: "Update task status",
        action_input: {
          taskId: expectedTaskId,
          task_id: "66666666-6666-4666-8666-666666666666",
          status: "done",
        },
        trigger_event: {
          key: "task-event-precedence",
          data: { taskId: "77777777-7777-4777-8777-777777777777" },
        },
      }),
    )
    expect(calls[0].args.p_task_id).toBe(expectedTaskId)
  })

  it("rejects an invalid higher-precedence action task ID instead of falling back", async () => {
    const { admin, calls } = createAdmin({})
    await expect(
      executeWorkflowAction(
        admin,
        createJob({
          action_type: "Update task status",
          action_input: { taskId: "not-a-uuid", status: "done" },
          trigger_event: {
            key: "task-event-invalid-precedence",
            data: { taskId: "55555555-5555-4555-8555-555555555555" },
          },
        }),
      ),
    ).rejects.toThrow("valid taskId")
    expect(calls).toHaveLength(0)
  })

  it("rejects invalid task status before making an RPC", async () => {
    const { admin, calls } = createAdmin({})
    await expect(
      executeWorkflowAction(
        admin,
        createJob({
          action_type: "Update task status",
          action_input: { taskId: "55555555-5555-4555-8555-555555555555", status: "Doing" },
        }),
      ),
    ).rejects.toThrow("Unsupported task status")
    expect(calls).toHaveLength(0)
  })

  it("rejects an update action without a UUID task ID", async () => {
    const { admin, calls } = createAdmin({})
    await expect(
      executeWorkflowAction(
        admin,
        createJob({ action_type: "Update task status", action_input: { status: "done" } }),
      ),
    ).rejects.toThrow("valid taskId")
    expect(calls).toHaveLength(0)
  })

  it("records notifications through a durable idempotent RPC", async () => {
    const { admin, calls } = createAdmin({
      workflow_create_notification_v2: () => ({ notificationId: "n-1" }),
    })
    await executeWorkflowAction(
      admin,
      createJob({
        action_type: "Create in-app notification",
        action_input: { title: "Review", message: "Please review." },
      }),
    )
    expect(calls[0].functionName).toBe("workflow_create_notification_v2")
  })

  it("records execution markers instead of returning a fake success", async () => {
    const { admin, calls } = createAdmin({
      workflow_record_execution_v2: () => ({ recorded: true }),
    })
    const result = await executeWorkflowAction(
      admin,
      createJob({ action_type: "Record workflow execution", action_input: {} }),
    )
    expect(result).toEqual({ recorded: true })
    expect(calls[0].functionName).toBe("workflow_record_execution_v2")
  })

  it("fails unsupported action types permanently", async () => {
    const { admin } = createAdmin({})
    await expect(
      executeWorkflowAction(admin, createJob({ action_type: "Send email" })),
    ).rejects.toThrow("Unsupported workflow action")
  })
})

describe("workflow worker v2 batch state transitions", () => {
  beforeEach(() => vi.useRealTimers())

  it("runs recovery, claims one action at a time, and records completion", async () => {
    let claimCount = 0
    const { admin, calls } = createAdmin({
      recover_expired_workflow_actions_v2: () => 2,
      claim_next_workflow_action_v2: () => {
        claimCount += 1
        return claimCount === 1 ? [createJob()] : []
      },
      workflow_create_task_v2: () => ({ taskId: "task-2" }),
      complete_workflow_action_v2: () => true,
    })

    const result = await processWorkflowBatch(admin, 10)
    expect(result).toEqual({
      recovered: 2,
      claimed: 1,
      completed: 1,
      failed: 0,
      retryScheduled: 0,
      stale: 0,
    })
    expect(calls[0].functionName).toBe("recover_expired_workflow_actions_v2")
    expect(calls[0].args).toEqual({})
    expect(
      calls.filter((call) => call.functionName === "claim_next_workflow_action_v2"),
    ).toHaveLength(2)
    const claim = calls.find((call) => call.functionName === "claim_next_workflow_action_v2")
    expect(claim?.args).toEqual({ p_lease_seconds: 300 })
    const completion = calls.find((call) => call.functionName === "complete_workflow_action_v2")
    expect(completion?.args).toMatchObject({
      p_organization_id: "11111111-1111-4111-8111-111111111111",
      p_execution_id: "22222222-2222-4222-8222-222222222222",
      p_action_id: "33333333-3333-4333-8333-333333333333",
      p_lease_token: "44444444-4444-4444-8444-444444444444",
      p_output: { taskId: "task-2" },
    })
  })

  it("normalizes a single claimed row object and ignores invalid claim rows", async () => {
    let claimCount = 0
    const { admin, calls } = createAdmin({
      recover_expired_workflow_actions_v2: () => 0,
      claim_next_workflow_action_v2: () =>
        ++claimCount === 1 ? createJob() : [{ action_type: "bad row" }],
      workflow_create_task_v2: () => ({ taskId: "task-normalized" }),
      complete_workflow_action_v2: () => true,
    })

    const result = await processWorkflowBatch(admin, 4)
    expect(result.claimed).toBe(1)
    expect(result.completed).toBe(1)
    expect(
      calls.filter((call) => call.functionName === "claim_next_workflow_action_v2"),
    ).toHaveLength(2)
  })

  it("schedules retry only for transient database errors", async () => {
    let claims = 0
    const { admin, calls } = createAdmin({
      recover_expired_workflow_actions_v2: () => 0,
      claim_next_workflow_action_v2: () => (++claims === 1 ? [createJob()] : []),
      workflow_create_task_v2: () => {
        const error = Object.assign(new Error("connection reset"), { code: "08006" })
        throw error
      },
      fail_workflow_action_v2: () => "retry_scheduled",
    })

    const result = await processWorkflowBatch(admin, 2)
    const failCall = calls.find((call) => call.functionName === "fail_workflow_action_v2")
    expect(failCall?.args).toEqual({
      p_organization_id: "11111111-1111-4111-8111-111111111111",
      p_execution_id: "22222222-2222-4222-8222-222222222222",
      p_action_id: "33333333-3333-4333-8333-333333333333",
      p_lease_token: "44444444-4444-4444-8444-444444444444",
      p_error: "connection reset",
      p_retry: true,
    })
    expect(result.retryScheduled).toBe(1)
  })

  it("renews the action lease with the claimed fencing token", async () => {
    vi.useFakeTimers()
    let claims = 0
    let releaseAction: (() => void) | undefined
    let actionStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      actionStarted = resolve
    })
    const blockedAction = new Promise<void>((resolve) => {
      releaseAction = resolve
    })
    const { admin, calls } = createAdmin({
      recover_expired_workflow_actions_v2: () => 0,
      claim_next_workflow_action_v2: () => (++claims === 1 ? [createJob()] : []),
      workflow_create_task_v2: async () => {
        actionStarted?.()
        await blockedAction
        return { taskId: "task-heartbeat" }
      },
      renew_workflow_action_lease_v2: () => true,
      complete_workflow_action_v2: () => true,
    })

    try {
      const batch = processWorkflowBatch(admin, 2)
      await started
      await vi.advanceTimersByTimeAsync(150_000)
      releaseAction?.()
      await batch
      const renewal = calls.find((call) => call.functionName === "renew_workflow_action_lease_v2")
      expect(renewal?.args).toEqual({
        p_organization_id: "11111111-1111-4111-8111-111111111111",
        p_execution_id: "22222222-2222-4222-8222-222222222222",
        p_action_id: "33333333-3333-4333-8333-333333333333",
        p_lease_token: "44444444-4444-4444-8444-444444444444",
        p_lease_seconds: 300,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not retry permanent input errors", async () => {
    let claims = 0
    const { admin, calls } = createAdmin({
      recover_expired_workflow_actions_v2: () => 0,
      claim_next_workflow_action_v2: () => (++claims === 1 ? [createJob()] : []),
      workflow_create_task_v2: () => {
        const error = Object.assign(new Error("invalid task title"), { code: "22023" })
        throw error
      },
      fail_workflow_action_v2: () => "failed",
    })

    const result = await processWorkflowBatch(admin, 2)
    const failCall = calls.find((call) => call.functionName === "fail_workflow_action_v2")
    expect(failCall?.args.p_retry).toBe(false)
    expect(result.failed).toBe(1)
    expect(result.retryScheduled).toBe(0)
  })

  it("does not count a stale lease completion as success", async () => {
    let claims = 0
    const { admin } = createAdmin({
      recover_expired_workflow_actions_v2: () => 0,
      claim_next_workflow_action_v2: () => (++claims === 1 ? [createJob()] : []),
      workflow_create_task_v2: () => ({ taskId: "task-3" }),
      complete_workflow_action_v2: () => false,
    })

    const result = await processWorkflowBatch(admin, 2)
    expect(result.completed).toBe(0)
    expect(result.stale).toBe(1)
  })
})
