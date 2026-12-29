const DEFAULT_LEASE_SECONDS = 300
const DEFAULT_BATCH_SIZE = 10

export type WorkflowRpcResult = {
  data: unknown
  error: unknown | null
}

export type WorkflowAdminClient = {
  rpc(functionName: string, args?: Record<string, unknown>): Promise<WorkflowRpcResult>
}

export type ClaimedWorkflowAction = {
  organization_id: string
  execution_id: string
  action_id: string
  action_index: number
  action_type: string
  action_input: Record<string, unknown>
  trigger_event: {
    key?: string
    trigger?: string
    data?: Record<string, unknown>
  }
  idempotency_key: string
  lease_token: string
}

export type WorkflowBatchResult = {
  recovered: number
  claimed: number
  completed: number
  failed: number
  retryScheduled: number
  stale: number
}

export class WorkflowActionError extends Error {
  readonly retryable: boolean

  constructor(message: string, retryable = false) {
    super(message)
    this.name = "WorkflowActionError"
    this.retryable = retryable
  }
}

export class WorkflowLeaseLostError extends Error {
  constructor(message = "Workflow action lease was lost before completion.") {
    super(message)
    this.name = "WorkflowLeaseLostError"
  }
}

function errorRecord(error: unknown): Record<string, unknown> {
  return error && typeof error === "object" ? (error as Record<string, unknown>) : {}
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  const record = errorRecord(error)
  return typeof record.message === "string" ? record.message : String(error)
}

function normalizeRows(data: unknown): ClaimedWorkflowAction[] {
  const values = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : []
  return values.filter(
    (value): value is ClaimedWorkflowAction =>
      Boolean(value) &&
      typeof value === "object" &&
      typeof (value as ClaimedWorkflowAction).organization_id === "string" &&
      typeof (value as ClaimedWorkflowAction).execution_id === "string" &&
      typeof (value as ClaimedWorkflowAction).action_id === "string" &&
      typeof (value as ClaimedWorkflowAction).action_type === "string" &&
      typeof (value as ClaimedWorkflowAction).lease_token === "string" &&
      typeof (value as ClaimedWorkflowAction).idempotency_key === "string",
  )
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  )
}

function normalizePriority(value: unknown): "low" | "medium" | "high" | "urgent" {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "medium"
  const aliases: Record<string, "low" | "medium" | "high" | "urgent"> = {
    low: "low",
    medium: "medium",
    normal: "medium",
    high: "high",
    urgent: "urgent",
  }
  const result = aliases[normalized]
  if (!result) throw new WorkflowActionError("Create task priority is invalid.")
  return result
}

function normalizeTaskStatus(
  value: unknown,
): "todo" | "in_progress" | "in_review" | "blocked" | "done" | "cancelled" {
  if (typeof value !== "string") {
    throw new WorkflowActionError("Update task status is required.")
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
  const aliases: Record<
    string,
    "todo" | "in_progress" | "in_review" | "blocked" | "done" | "cancelled"
  > = {
    todo: "todo",
    to_do: "todo",
    in_progress: "in_progress",
    in_review: "in_review",
    blocked: "blocked",
    done: "done",
    completed: "done",
    cancelled: "cancelled",
    canceled: "cancelled",
  }
  const result = aliases[normalized]
  if (!result) throw new WorkflowActionError(`Unsupported task status: ${value}`)
  return result
}

function classifyRetryable(error: unknown): boolean {
  if (error instanceof WorkflowActionError) return error.retryable
  if (error instanceof WorkflowLeaseLostError) return false

  const record = errorRecord(error)
  const code = typeof record.code === "string" ? record.code : ""
  const status = typeof record.status === "number" ? record.status : 0

  // PostgreSQL connection, serialization/deadlock, resource and lock errors;
  // transient gateway/server responses; and network failures without a SQLSTATE.
  if (/^(08|40|53|55|57)/.test(code)) return true
  if ([408, 425, 429, 500, 502, 503, 504].includes(status)) return true
  if (!code && !status) return true

  // Validation, authorization, missing-row, constraint and unsupported-action
  // errors are permanent until the workflow definition/input is corrected.
  return false
}

async function callRpc<T>(
  admin: WorkflowAdminClient,
  functionName: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await admin.rpc(functionName, args)
  if (error) throw error
  return data as T
}

export async function executeWorkflowAction(
  admin: WorkflowAdminClient,
  job: ClaimedWorkflowAction,
): Promise<Record<string, unknown>> {
  if (!job.idempotency_key) {
    throw new WorkflowActionError("Claimed workflow action has no idempotency key.")
  }

  const base = {
    p_organization_id: job.organization_id,
    p_execution_id: job.execution_id,
    p_action_id: job.action_id,
    p_lease_token: job.lease_token,
    p_idempotency_key: job.idempotency_key,
  }

  switch (job.action_type) {
    case "Create task": {
      const title = typeof job.action_input.title === "string" ? job.action_input.title.trim() : ""
      if (!title || title.length > 240) {
        throw new WorkflowActionError("Create task title must contain 1-240 characters.")
      }
      const priority = normalizePriority(job.action_input.priority)
      const assignee =
        typeof job.action_input.assignee === "string"
          ? job.action_input.assignee.trim()
          : typeof job.action_input.assignee_name === "string"
            ? job.action_input.assignee_name.trim()
            : ""
      const description =
        typeof job.action_input.description === "string"
          ? job.action_input.description
          : "Created by workflow"

      return await callRpc<Record<string, unknown>>(admin, "workflow_create_task_v2", {
        ...base,
        p_title: title,
        p_priority: priority,
        p_assignee_name: assignee || null,
        p_description: description,
      })
    }

    case "Update task status": {
      const taskId =
        job.action_input.taskId ??
        job.action_input.task_id ??
        job.trigger_event?.data?.taskId ??
        job.trigger_event?.data?.task_id
      if (!isUuid(taskId)) {
        throw new WorkflowActionError(
          "Update task status requires a valid taskId in the action or trigger event.",
        )
      }
      const status = normalizeTaskStatus(job.action_input.status)
      return await callRpc<Record<string, unknown>>(admin, "workflow_update_task_status_v2", {
        ...base,
        p_task_id: taskId,
        p_status: status,
      })
    }

    case "Create in-app notification": {
      const title = typeof job.action_input.title === "string" ? job.action_input.title.trim() : ""
      const message =
        typeof job.action_input.message === "string" ? job.action_input.message.trim() : ""
      if (!title || !message) {
        throw new WorkflowActionError("Notification requires a title and message.")
      }
      return await callRpc<Record<string, unknown>>(admin, "workflow_create_notification_v2", {
        ...base,
        p_title: title,
        p_message: message,
      })
    }

    case "Record workflow execution": {
      const detail =
        typeof job.action_input.detail === "string"
          ? job.action_input.detail
          : "Workflow action recorded"
      return await callRpc<Record<string, unknown>>(admin, "workflow_record_execution_v2", {
        ...base,
        p_detail: detail,
      })
    }

    default:
      throw new WorkflowActionError(`Unsupported workflow action: ${job.action_type}`)
  }
}

type LeaseHeartbeat = {
  stopAndCheck(): Promise<void>
}

function startLeaseHeartbeat(
  admin: WorkflowAdminClient,
  job: ClaimedWorkflowAction,
  leaseSeconds: number,
): LeaseHeartbeat {
  let stopped = false
  let failure: Error | null = null
  let inFlight: Promise<void> | null = null

  const timer = setInterval(
    () => {
      if (stopped || inFlight || failure) return

      inFlight = (async () => {
        try {
          const renewed = await callRpc<unknown>(admin, "renew_workflow_action_lease_v2", {
            p_organization_id: job.organization_id,
            p_execution_id: job.execution_id,
            p_action_id: job.action_id,
            p_lease_token: job.lease_token,
            p_lease_seconds: leaseSeconds,
          })
          if (renewed !== true) {
            failure = new WorkflowLeaseLostError("Workflow action lease renewal was rejected.")
          }
        } catch (cause) {
          // A transient renewal transport failure is retried through the fenced
          // failure RPC; a confirmed rejected lease remains permanently stale.
          failure = new WorkflowActionError(
            `Workflow action lease renewal failed: ${errorText(cause)}`,
            classifyRetryable(cause),
          )
        }
      })().finally(() => {
        inFlight = null
      })
    },
    Math.max(10_000, Math.floor((leaseSeconds * 1000) / 2)),
  )

  return {
    async stopAndCheck() {
      stopped = true
      clearInterval(timer)
      if (inFlight) await inFlight
      if (failure) throw failure
    },
  }
}

export async function processWorkflowBatch(
  admin: WorkflowAdminClient,
  requestedLimit = DEFAULT_BATCH_SIZE,
): Promise<WorkflowBatchResult> {
  const limit = Math.max(1, Math.min(25, Math.trunc(requestedLimit)))
  const result: WorkflowBatchResult = {
    recovered: 0,
    claimed: 0,
    completed: 0,
    failed: 0,
    retryScheduled: 0,
    stale: 0,
  }

  const recovered = await callRpc<unknown>(admin, "recover_expired_workflow_actions_v2", {})
  result.recovered = typeof recovered === "number" ? recovered : 0

  for (let index = 0; index < limit; index += 1) {
    const claimedData = await callRpc<unknown>(admin, "claim_next_workflow_action_v2", {
      p_lease_seconds: DEFAULT_LEASE_SECONDS,
    })
    const jobs = normalizeRows(claimedData)
    if (jobs.length === 0) break

    const job = jobs[0]
    result.claimed += 1
    const heartbeat = startLeaseHeartbeat(admin, job, DEFAULT_LEASE_SECONDS)

    try {
      const output = await executeWorkflowAction(admin, job)
      await heartbeat.stopAndCheck()

      const completed = await callRpc<unknown>(admin, "complete_workflow_action_v2", {
        p_organization_id: job.organization_id,
        p_execution_id: job.execution_id,
        p_action_id: job.action_id,
        p_lease_token: job.lease_token,
        p_output: output,
      })

      if (completed !== true) {
        result.stale += 1
        continue
      }
      result.completed += 1
    } catch (cause) {
      try {
        await heartbeat.stopAndCheck()
      } catch {
        // Lease loss is handled by the fenced failure RPC below, which returns
        // "stale" instead of changing state under a newer worker lease.
      }

      const failed = await callRpc<unknown>(admin, "fail_workflow_action_v2", {
        p_organization_id: job.organization_id,
        p_execution_id: job.execution_id,
        p_action_id: job.action_id,
        p_lease_token: job.lease_token,
        p_error: errorText(cause).slice(0, 4000),
        p_retry: classifyRetryable(cause),
      })

      if (failed === "retry_scheduled") {
        result.failed += 1
        result.retryScheduled += 1
      } else if (failed === "failed") {
        result.failed += 1
      } else if (failed === "stale") {
        result.stale += 1
      } else {
        throw new Error(`Unexpected fail_workflow_action_v2 result: ${String(failed)}`)
      }
    }
  }

  return result
}
