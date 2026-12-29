const DEFAULT_LEASE_SECONDS = 300
const TASK_STATUSES = new Set(["todo", "in_progress", "in_review", "blocked", "done", "cancelled"])
const TASK_PRIORITIES = new Set(["low", "medium", "high", "urgent"])

export type WorkflowAdminClient = {
  rpc(
    functionName: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: unknown | null }>
}

export type ClaimedAction = {
  organization_id: string
  execution_id: string
  action_id: string
  action_type: string
  action_input: Record<string, unknown>
  trigger_event: Record<string, unknown>
  idempotency_key: string | null
  lease_token: string
}

export class PermanentWorkflowError extends Error {}
export class TransientWorkflowError extends Error {}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizeRows(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === "object") return [data]
  return []
}

function normalizeEnum(value: unknown): string | null {
  if (typeof value !== "string") return null
  return value.trim().toLowerCase().replace(/\s+/g, "_")
}

function normalizeTaskStatus(value: unknown): string | null {
  const normalized = normalizeEnum(value)
  if (normalized === "to_do") return "todo"
  return normalized
}

function classifyRpcError(error: unknown): TransientWorkflowError | PermanentWorkflowError {
  const text = errorText(error).toLowerCase()
  if (
    text.includes("network") ||
    text.includes("timeout") ||
    text.includes("temporar") ||
    text.includes("connection") ||
    text.includes("57p01") ||
    text.includes("40001") ||
    text.includes("55p03")
  ) {
    return new TransientWorkflowError(errorText(error))
  }
  return new PermanentWorkflowError(errorText(error))
}

export async function executeWorkflowAction(
  admin: WorkflowAdminClient,
  job: ClaimedAction,
): Promise<{ output: Record<string, unknown> }> {
  if (job.action_type === "Create task") {
    const title = typeof job.action_input.title === "string" ? job.action_input.title.trim() : ""
    if (!title || title.length > 240) {
      throw new PermanentWorkflowError("Create task title must contain 1 to 240 characters.")
    }
    const priority = normalizeEnum(job.action_input.priority)
    if (!priority || !TASK_PRIORITIES.has(priority)) {
      throw new PermanentWorkflowError("Create task priority is invalid.")
    }
    const status = normalizeTaskStatus(job.action_input.status) ?? "todo"
    if (!TASK_STATUSES.has(status)) {
      throw new PermanentWorkflowError("Create task status is invalid.")
    }
    const assignee =
      typeof job.action_input.assignee === "string" ? job.action_input.assignee.trim() : ""
    if (!job.idempotency_key) {
      throw new PermanentWorkflowError("Create task requires an execution action idempotency key.")
    }
    const { data, error } = await admin.rpc("workflow_create_task", {
      p_organization_id: job.organization_id,
      p_idempotency_key: job.idempotency_key,
      p_title: title,
      p_priority: priority,
      p_status: status,
      p_assignee_name: assignee,
    })
    if (error) throw classifyRpcError(error)
    if (typeof data !== "string") {
      throw new TransientWorkflowError("Task creation RPC returned no task id.")
    }
    return { output: { taskId: data } }
  }

  if (job.action_type === "Update task status") {
    const eventData =
      job.trigger_event && typeof job.trigger_event.data === "object"
        ? (job.trigger_event.data as Record<string, unknown>)
        : {}
    const taskId =
      typeof eventData.taskId === "string"
        ? eventData.taskId
        : typeof job.action_input.taskId === "string"
          ? job.action_input.taskId
          : ""
    const status = normalizeTaskStatus(job.action_input.status)
    if (!taskId) throw new PermanentWorkflowError("Update task status is missing trigger taskId.")
    if (!status || !TASK_STATUSES.has(status)) {
      throw new PermanentWorkflowError("Update task status is invalid.")
    }
    const { data, error } = await admin.rpc("workflow_update_task_status", {
      p_organization_id: job.organization_id,
      p_task_id: taskId,
      p_status: status,
    })
    if (error) throw classifyRpcError(error)
    if (data !== true) {
      throw new PermanentWorkflowError("The intended task was not found in this organization.")
    }
    return { output: { taskId, status } }
  }

  throw new PermanentWorkflowError(`Unsupported workflow action: ${job.action_type}`)
}

async function renewLease(admin: WorkflowAdminClient, job: ClaimedAction): Promise<boolean> {
  const { data, error } = await admin.rpc("renew_workflow_action_lease", {
    p_organization_id: job.organization_id,
    p_execution_id: job.execution_id,
    p_action_id: job.action_id,
    p_lease_token: job.lease_token,
    p_lease_seconds: DEFAULT_LEASE_SECONDS,
  })
  if (error) return false
  return data === true
}

export async function processWorkflowBatch(
  admin: WorkflowAdminClient,
  limit = 10,
): Promise<{
  claimed: number
  completed: number
  failed: number
  retryScheduled: number
}> {
  let claimed = 0
  let completed = 0
  let failed = 0
  let retryScheduled = 0

  for (let index = 0; index < limit; index += 1) {
    const { data, error } = await admin.rpc("claim_next_workflow_action", {
      p_lease_seconds: DEFAULT_LEASE_SECONDS,
    })
    if (error) throw new Error(`Unable to claim workflow action: ${errorText(error)}`)
    const jobs = normalizeRows(data) as ClaimedAction[]
    if (jobs.length === 0) break
    claimed += jobs.length

    for (const job of jobs) {
      let stopped = false
      let leaseAlive = true
      let stopRenewal = () => {}
      const stoppedSignal = new Promise<void>((resolve) => {
        stopRenewal = resolve
      })
      let renewalInFlight: Promise<void> = Promise.resolve()
      const renewal = async () => {
        renewalInFlight = (async () => {
          while (!stopped) {
            await Promise.race([
              new Promise<void>((resolve) =>
                setTimeout(resolve, (DEFAULT_LEASE_SECONDS / 2) * 1000),
              ),
              stoppedSignal,
            ])
            if (stopped) return
            leaseAlive = await renewLease(admin, job)
            if (!leaseAlive) return
          }
        })()
        await renewalInFlight
      }
      void renewal()

      let permanent = false
      let transient = false
      let result: { output: Record<string, unknown> } | null = null
      try {
        result = await executeWorkflowAction(admin, job)
      } catch (cause) {
        permanent = cause instanceof PermanentWorkflowError
        transient = cause instanceof TransientWorkflowError
        if (!permanent && !transient) permanent = true
      } finally {
        stopped = true
        stopRenewal()
        await renewalInFlight
      }

      if (!leaseAlive) {
        failed += 1
        continue
      }

      if (result) {
        const { data: completeData, error: completeError } = await admin.rpc(
          "complete_workflow_action",
          {
            p_organization_id: job.organization_id,
            p_execution_id: job.execution_id,
            p_action_id: job.action_id,
            p_lease_token: job.lease_token,
            p_output: result.output,
          },
        )
        if (completeError || completeData !== true) {
          failed += 1
          continue
        }
        completed += 1
        continue
      }

      const shouldRetry = transient
      const { data: failData, error: failError } = await admin.rpc("fail_workflow_action", {
        p_organization_id: job.organization_id,
        p_execution_id: job.execution_id,
        p_action_id: job.action_id,
        p_lease_token: job.lease_token,
        p_error: permanent
          ? "Permanent workflow action error."
          : "Transient workflow action error.",
        p_retry: shouldRetry,
      })
      if (
        !failError &&
        failData &&
        typeof failData === "object" &&
        (failData as Record<string, unknown>).accepted === true
      ) {
        failed += 1
        if (shouldRetry && (failData as Record<string, unknown>).retry_scheduled === true)
          retryScheduled += 1
      }
    }
  }

  return { claimed, completed, failed, retryScheduled }
}
