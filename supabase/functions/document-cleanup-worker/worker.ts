export const DOCUMENT_BUCKET = "nexora-documents"
const STORAGE_DELETE_BATCH_SIZE = 100
const DEFAULT_OPERATION_BATCH_SIZE = 10

type RpcResponse = { data: unknown; error: unknown | null }
type StorageResponse = { data: unknown; error: unknown | null }

export type CleanupOperation = {
  operation_id: string
  operation_type: "create_upload" | "new_version" | "delete_document"
  organization_id: string
  document_id: string
  lease_token: string
  attempt_count: number
}

export type CleanupAdminClient = {
  rpc(
    functionName: string,
    args?: Record<string, unknown>,
  ): Promise<RpcResponse>
  storage: {
    from(bucket: string): {
      remove(paths: string[]): Promise<StorageResponse>
    }
  }
}

export type CleanupBatchResult = {
  claimed: number
  completed: number
  retryScheduled: number
  retrySchedulingFailed: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

/**
 * Processes only database-claimed jobs and removes only paths returned by the
 * lease-checked database RPC. Request bodies never supply operation IDs or paths.
 */
export async function processCleanupBatch(
  admin: CleanupAdminClient,
  limit = DEFAULT_OPERATION_BATCH_SIZE,
): Promise<CleanupBatchResult> {
  const { data: jobsData, error: claimError } = await admin.rpc(
    "claim_document_cleanup_operations",
    { p_limit: Math.min(Math.max(Math.trunc(limit), 1), 25) },
  )
  if (claimError) throw new Error(`Unable to claim cleanup operations: ${messageOf(claimError)}`)

  const claimedJobs = (jobsData ?? []) as CleanupOperation[]
  const result: CleanupBatchResult = {
    claimed: claimedJobs.length,
    completed: 0,
    retryScheduled: 0,
    retrySchedulingFailed: 0,
  }

  for (const job of claimedJobs) {
    try {
      const { data: pathsData, error: pathsError } = await admin.rpc(
        "document_cleanup_storage_paths",
        {
          p_operation_id: job.operation_id,
          p_lease_token: job.lease_token,
        },
      )
      if (pathsError) throw pathsError

      const safePaths = (pathsData ?? []) as string[]
      const storage = admin.storage.from(DOCUMENT_BUCKET)
      for (const batch of chunks(safePaths, STORAGE_DELETE_BATCH_SIZE)) {
        const { error } = await storage.remove(batch)
        if (error) throw error
      }

      const { data: completed, error: completeError } = await admin.rpc(
        "complete_document_cleanup_operation",
        {
          p_operation_id: job.operation_id,
          p_lease_token: job.lease_token,
        },
      )
      if (completeError) throw completeError
      if (completed !== true) throw new Error("Cleanup completion was not confirmed.")
      result.completed += 1
    } catch (cause) {
      const { data: retryScheduled, error: retryError } = await admin.rpc(
        "fail_document_cleanup_operation",
        {
          p_operation_id: job.operation_id,
          p_lease_token: job.lease_token,
          p_error: messageOf(cause).slice(0, 1000),
        },
      )
      if (retryError || retryScheduled !== true) {
        result.retrySchedulingFailed += 1
      } else {
        result.retryScheduled += 1
      }
    }
  }

  return result
}
