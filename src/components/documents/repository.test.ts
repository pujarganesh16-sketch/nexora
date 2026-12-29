import { describe, expect, it } from "vitest"
import { createDocumentId, isDocumentRecord } from "./repository"
import type { DocumentRecord } from "./types"

function validDocument(): DocumentRecord {
  return {
    id: "document-1",
    name: "Service agreement",
    description: "Signed master agreement",
    fileName: "agreement.pdf",
    mimeType: "application/pdf",
    size: 4,
    blob: new Blob(["test"], { type: "application/pdf" }),
    folder: "Contracts",
    category: "Contracts",
    tags: ["legal"],
    customerId: "customer-1",
    taskId: "task-1",
    createdAt: "2026-12-25T10:00:00.000Z",
    updatedAt: "2026-12-25T10:00:00.000Z",
    archivedAt: null,
    versions: [],
    activity: [
      {
        id: "activity-1",
        kind: "Uploaded",
        detail: "Uploaded agreement.pdf.",
        createdAt: "2026-12-25T10:00:00.000Z",
      },
    ],
  }
}

describe("document repository validation", () => {
  it("accepts a valid document record", () => {
    expect(isDocumentRecord(validDocument())).toBe(true)
  })

  it("rejects records without a file blob", () => {
    const record = { ...validDocument(), blob: "not-a-file" }
    expect(isDocumentRecord(record)).toBe(false)
  })

  it("rejects unsupported document categories", () => {
    const record = { ...validDocument(), category: "Unknown" }
    expect(isDocumentRecord(record)).toBe(false)
  })

  it("rejects malformed version entries", () => {
    const record = { ...validDocument(), versions: [{ id: "broken" }] }
    expect(isDocumentRecord(record)).toBe(false)
  })

  it("creates non-empty document identifiers", () => {
    expect(createDocumentId()).toBeTruthy()
  })
})
