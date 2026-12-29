import { beforeEach, describe, expect, it, vi } from "vitest"

const mockState = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; filters: Array<[string, string, unknown]> }>,
  responses: {} as Record<string, unknown[]>,
}))

vi.mock("./client", () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      const call = { table, filters: [] as Array<[string, string, unknown]> }
      mockState.calls.push(call)
      type QueryResult = { data: unknown[]; error: null }
      type Query = {
        select: (columns: string) => Query
        eq: (column: string, value: unknown) => Query
        is: (column: string, value: unknown) => Query
        in: (column: string, value: unknown) => Query
        order: (column: string, options: unknown) => Query
        then: <TResult1 = QueryResult, TResult2 = never>(
          onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) => PromiseLike<TResult1 | TResult2>
      }
      const query = {} as Query
      Object.assign(query, {
        select: () => query,
        eq: (column: string, value: unknown) => {
          call.filters.push(["eq", column, value])
          return query
        },
        is: (column: string, value: unknown) => {
          call.filters.push(["is", column, value])
          return query
        },
        in: (column: string, value: unknown) => {
          call.filters.push(["in", column, value])
          return query
        },
        order: () => query,
        then: (
          onfulfilled: (value: QueryResult) => unknown,
          onrejected?: (reason: unknown) => unknown,
        ) =>
          Promise.resolve({ data: mockState.responses[table] ?? [], error: null }).then(
            onfulfilled,
            onrejected,
          ),
      })
      return query
    },
  }),
}))

import { listBackendDocuments } from "./documents"

const organizationId = "11111111-1111-4111-8111-111111111111"
const documentId = "22222222-2222-4222-8222-222222222222"

beforeEach(() => {
  mockState.calls = []
  mockState.responses = {
    documents: [
      {
        id: documentId,
        organization_id: organizationId,
        customer_id: null,
        task_id: null,
        display_name: "Workspace contract",
        file_name: "contract.pdf",
        storage_path: `${organizationId}/${documentId}/33333333-3333-4333-8333-333333333333-contract.pdf`,
        mime_type: "application/pdf",
        size_bytes: 10,
        folder: "Contracts",
        category: "Contracts",
        description: "",
        tags: [],
        archived_at: null,
        created_at: "2026-12-29T10:00:00.000Z",
        updated_at: "2026-12-29T10:00:00.000Z",
        uploaded_by: null,
      },
    ],
    document_versions: [],
    activity_events: [],
  }
})

describe("organization-scoped document listing", () => {
  it("applies the active organization to document, version, and activity queries", async () => {
    const documents = await listBackendDocuments(organizationId)

    expect(documents.map((document) => document.name)).toEqual(["Workspace contract"])
    for (const table of ["documents", "document_versions", "activity_events"]) {
      const query = mockState.calls.find((call) => call.table === table)
      expect(query?.filters).toContainEqual(["eq", "organization_id", organizationId])
    }
    expect(mockState.calls.find((call) => call.table === "documents")?.filters).toContainEqual([
      "is",
      "deletion_requested_at",
      null,
    ])
  })
})
