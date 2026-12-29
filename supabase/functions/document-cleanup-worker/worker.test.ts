import { processCleanupBatch, type CleanupAdminClient, type CleanupOperation } from "./worker.ts"

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function createAdmin(jobs: CleanupOperation[]) {
  const calls: Array<{ name: string; args?: Record<string, unknown> }> = []
  const removed: string[][] = []
  const responses = new Map<string, { data: unknown; error: unknown | null }>()
  const admin: CleanupAdminClient = {
    // deno-lint-ignore require-await
    async rpc(name, args) {
      calls.push({ name, args })
      const configured = responses.get(name)
      if (configured) return configured
      if (name === "claim_document_cleanup_operations") return { data: jobs, error: null }
      if (name === "document_cleanup_storage_paths") {
        return { data: ["org/doc/object.pdf"], error: null }
      }
      return { data: true, error: null }
    },
    storage: {
      from(bucket) {
        assert(bucket === "nexora-documents", "worker used an unexpected bucket")
        return {
          // deno-lint-ignore require-await
          async remove(paths) {
            removed.push(paths)
            return { data: paths, error: null }
          },
        }
      },
    },
  }
  return { admin, calls, removed, responses }
}

Deno.test("claims a batch, deletes database-returned paths, and completes the lease", async () => {
  const job: CleanupOperation = {
    operation_id: "operation-1",
    operation_type: "delete_document",
    organization_id: "organization-1",
    document_id: "document-1",
    lease_token: "lease-1",
    attempt_count: 1,
  }
  const harness = createAdmin([job])
  const result = await processCleanupBatch(harness.admin)

  assert(result.claimed === 1, "expected one claimed operation")
  assert(result.completed === 1, "expected operation to complete")
  assert(harness.removed.length === 1, "expected one Storage removal call")
  assert(harness.removed[0][0] === "org/doc/object.pdf", "unexpected Storage path")
  assert(
    harness.calls.some((call) => call.name === "complete_document_cleanup_operation"),
    "expected lease completion RPC",
  )
})

Deno.test("schedules a retry when Storage removal fails", async () => {
  const job: CleanupOperation = {
    operation_id: "operation-2",
    operation_type: "new_version",
    organization_id: "organization-1",
    document_id: "document-2",
    lease_token: "lease-2",
    attempt_count: 2,
  }
  const harness = createAdmin([job])
  harness.admin.storage.from = () => ({
    // deno-lint-ignore require-await
    async remove() {
      return { data: null, error: new Error("temporary Storage outage") }
    },
  })

  const result = await processCleanupBatch(harness.admin)
  assert(result.retryScheduled === 1, "expected retry to be scheduled")
  assert(
    harness.calls.some((call) => call.name === "fail_document_cleanup_operation"),
    "expected failure/retry RPC",
  )
  assert(
    !harness.calls.some((call) => call.name === "complete_document_cleanup_operation"),
    "must not complete an operation after failed Storage cleanup",
  )
})

Deno.test("limits the claim batch to at most 25 operations", async () => {
  const harness = createAdmin([])
  await processCleanupBatch(harness.admin, 500)
  const claim = harness.calls.find((call) => call.name === "claim_document_cleanup_operations")
  assert(claim?.args?.p_limit === 25, "claim limit was not clamped")
})

Deno.test("removes large version histories in bounded Storage API batches", async () => {
  const job: CleanupOperation = {
    operation_id: "operation-4",
    operation_type: "delete_document",
    organization_id: "organization-1",
    document_id: "document-4",
    lease_token: "lease-4",
    attempt_count: 1,
  }
  const harness = createAdmin([job])
  const paths = Array.from({ length: 205 }, (_, index) => `org/doc/${index}.pdf`)
  // deno-lint-ignore require-await
  harness.admin.rpc = async (name, args) => {
    harness.calls.push({ name, args })
    if (name === "claim_document_cleanup_operations") return { data: [job], error: null }
    if (name === "document_cleanup_storage_paths") return { data: paths, error: null }
    return { data: true, error: null }
  }

  const result = await processCleanupBatch(harness.admin)
  assert(result.completed === 1, "expected the operation to complete")
  assert(
    harness.removed.map((batch) => batch.length).join(",") === "100,100,5",
    "Storage removal was not split into batches of at most 100 paths",
  )
})

Deno.test("reports retry scheduling failures rather than hiding them", async () => {
  const job: CleanupOperation = {
    operation_id: "operation-5",
    operation_type: "delete_document",
    organization_id: "organization-1",
    document_id: "document-5",
    lease_token: "lease-5",
    attempt_count: 3,
  }
  const harness = createAdmin([job])
  harness.admin.storage.from = () => ({
    // deno-lint-ignore require-await
    async remove() {
      return { data: null, error: new Error("Storage unavailable") }
    },
  })
  // deno-lint-ignore require-await
  harness.admin.rpc = async (name, args) => {
    harness.calls.push({ name, args })
    if (name === "claim_document_cleanup_operations") return { data: [job], error: null }
    if (name === "document_cleanup_storage_paths") return { data: ["org/doc/file.pdf"], error: null }
    if (name === "fail_document_cleanup_operation") {
      return { data: false, error: new Error("lease expired before retry could be scheduled") }
    }
    return { data: true, error: null }
  }

  const result = await processCleanupBatch(harness.admin)
  assert(result.retrySchedulingFailed === 1, "retry scheduling failure was not reported")
  assert(result.retryScheduled === 0, "failed retry scheduling was counted as successful")
})
