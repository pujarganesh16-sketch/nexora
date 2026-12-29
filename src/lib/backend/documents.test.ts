import { describe, expect, it } from "vitest"
import { buildDocumentStoragePath, sanitizeDocumentFileName } from "./documents"

const organizationId = "11111111-1111-4111-8111-111111111111"
const documentId = "22222222-2222-4222-8222-222222222222"
const uniqueId = "33333333-3333-4333-8333-333333333333"

describe("document storage paths", () => {
  it("sanitizes path separators and control characters in uploaded file names", () => {
    const result = sanitizeDocumentFileName("agreement/ final\n.pdf")
    expect(result).toBe("agreement_ final_.pdf")
    // oxlint-disable-next-line no-control-regex -- verify unsafe characters are rejected.
    expect(result).not.toMatch(/[\\/\u0000-\u001f\u007f]/)
  })

  it("limits stored file names to 180 characters", () => {
    expect(sanitizeDocumentFileName(`${"a".repeat(250)}.pdf`)).toHaveLength(180)
  })

  it("places files under the organization and document folders", () => {
    expect(buildDocumentStoragePath(organizationId, documentId, "signed.pdf", uniqueId)).toBe(
      `${organizationId}/${documentId}/${uniqueId}-signed.pdf`,
    )
  })

  it("rejects invalid organization, document, or object IDs", () => {
    expect(() => buildDocumentStoragePath("not-a-uuid", documentId, "file.pdf", uniqueId)).toThrow(
      "Organization ID must be a valid UUID.",
    )
    expect(() => buildDocumentStoragePath(organizationId, "bad-id", "file.pdf", uniqueId)).toThrow(
      "Document ID must be a valid UUID.",
    )
  })
})
