import { beforeEach, describe, expect, it, vi } from "vitest"

const backendState = vi.hoisted(() => ({
  rpc: vi.fn(),
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> | undefined }>,
  fromCalls: [] as string[],
  queryCalls: [] as Array<{ method: string; args: unknown[] }>,
  rows: [] as unknown[],
  queryError: null as unknown,
}))

vi.mock("./client", () => ({
  getSupabaseClient: () => ({
    rpc: async (name: string, args?: Record<string, unknown>) => {
      backendState.rpcCalls.push({ name, args })
      return backendState.rpc(name, args)
    },
    from: (table: string) => {
      backendState.fromCalls.push(table)
      const builder = {
        select: (columns: string) => {
          backendState.queryCalls.push({ method: "select", args: [columns] })
          return builder
        },
        eq: (column: string, value: unknown) => {
          backendState.queryCalls.push({ method: "eq", args: [column, value] })
          return builder
        },
        is: (column: string, value: unknown) => {
          backendState.queryCalls.push({ method: "is", args: [column, value] })
          return builder
        },
        order: (column: string, options: unknown) => {
          backendState.queryCalls.push({ method: "order", args: [column, options] })
          return builder
        },
        limit: (value: number) => {
          backendState.queryCalls.push({ method: "limit", args: [value] })
          return builder
        },
        then: (resolve: (value: unknown) => unknown, reject: (cause: unknown) => unknown) =>
          Promise.resolve({ data: backendState.rows, error: backendState.queryError }).then(
            resolve,
            reject,
          ),
      }
      return builder
    },
  }),
}))

import {
  assignWorkflowApproval,
  decideWorkflowApproval,
  dispatchWorkflowEventToCloud,
  listWorkflowDefinitions,
  listWorkflowNotifications,
  startWorkflowExecution,
} from "./workflowAutomation"

const organizationId = "11111111-1111-4111-8111-111111111111"
const workflowId = "22222222-2222-4222-8222-222222222222"

beforeEach(() => {
  backendState.rpcCalls = []
  backendState.fromCalls = []
  backendState.queryCalls = []
  backendState.rows = []
  backendState.queryError = null
  backendState.rpc.mockReset().mockResolvedValue({ data: "run-id", error: null })
})

describe("workflow automation Supabase contracts", () => {
  it("starts executions through the v2 RPC with the stable event and idempotency key", async () => {
    const event = {
      key: "task.created:task-1",
      trigger: "Task created",
      data: { taskId: "task-1" },
    }
    await expect(
      startWorkflowExecution(organizationId, workflowId, event, `${workflowId}:${event.key}`),
    ).resolves.toBe("run-id")

    expect(backendState.rpcCalls).toEqual([
      {
        name: "start_workflow_execution_v2",
        args: {
          p_organization_id: organizationId,
          p_workflow_id: workflowId,
          p_trigger_event: event,
          p_idempotency_key: `${workflowId}:${event.key}`,
        },
      },
    ])
  })

  it("uses v2 approval decision and assignment RPC argument names", async () => {
    await decideWorkflowApproval("approval-1", "approved", "Reviewed")
    await assignWorkflowApproval("approval-1", "approver-1")
    expect(backendState.rpcCalls).toEqual([
      {
        name: "decide_workflow_approval_v2",
        args: { p_approval_id: "approval-1", p_decision: "approved", p_reason: "Reviewed" },
      },
      {
        name: "assign_workflow_approval_v2",
        args: { p_approval_id: "approval-1", p_assigned_approver_id: "approver-1" },
      },
    ])
  })

  it("reads organization-scoped durable notifications and includes read state", async () => {
    backendState.rows = [
      {
        id: "notice-1",
        organization_id: organizationId,
        execution_id: "run-1",
        action_id: "action-1",
        title: "Review",
        message: "Please review.",
        created_at: "2026-12-29T10:00:00.000Z",
        read_at: null,
      },
    ]
    const rows = await listWorkflowNotifications(organizationId)
    expect(rows).toHaveLength(1)
    expect(backendState.fromCalls).toEqual(["workflow_notifications"])
    expect(backendState.queryCalls).toContainEqual({
      method: "eq",
      args: ["organization_id", organizationId],
    })
    expect(backendState.queryCalls).toContainEqual({ method: "limit", args: [50] })
    expect(backendState.queryCalls[0].args[0]).toContain("read_at")
  })

  it("loads matching organization workflows and starts them with workflow-scoped keys", async () => {
    backendState.rows = [
      {
        id: workflowId,
        organization_id: organizationId,
        name: "Task notice",
        description: null,
        enabled: true,
        trigger_type: "Task created",
        conditions: [],
        actions: [{ id: "a1", type: "Record workflow execution" }],
        definition: { conditionLogic: "AND" },
        version: 2,
        created_at: "2026-12-29T09:00:00.000Z",
        updated_at: "2026-12-29T09:00:00.000Z",
      },
    ]
    await dispatchWorkflowEventToCloud(organizationId, {
      key: "task.created:task-1",
      trigger: "Task created",
      data: { taskPriority: "High" },
    })

    expect(backendState.fromCalls).toEqual(["workflows"])
    expect(backendState.queryCalls).toContainEqual({
      method: "eq",
      args: ["organization_id", organizationId],
    })
    expect(backendState.rpcCalls[0]).toMatchObject({
      name: "start_workflow_execution_v2",
      args: {
        p_workflow_id: workflowId,
        p_idempotency_key: `${workflowId}:task.created:task-1`,
      },
    })
    backendState.queryCalls = []
    await expect(listWorkflowDefinitions(organizationId)).resolves.toMatchObject([
      { id: workflowId, version: 2, conditionLogic: "AND" },
    ])
  })
})
