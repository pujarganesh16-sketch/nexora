import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const mockState = vi.hoisted(() => ({
  randomUUID: vi.fn(),
  rpc: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  download: vi.fn(),
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> | undefined }>,
}))

vi.mock("./client", () => {
  mockState.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
    mockState.rpcCalls.push({ name, args })
    if (name.startsWith("begin_document_") || name === "request_document_deletion") {
      return { data: args?.p_operation_id ?? operationId, error: null }
    }
    return { data: null, error: null }
  })
  mockState.upload.mockImplementation(async () => ({ data: null, error: null }))
  mockState.remove.mockImplementation(async () => ({ data: null, error: null }))
  mockState.download.mockImplementation(async () => ({ data: new Blob(["contents"]), error: null }))

  return {
    getSupabaseClient: vi.fn(() => ({
      rpc: mockState.rpc,
      storage: {
        from: vi.fn(() => ({
          upload: mockState.upload,
          remove: mockState.remove,
          download: mockState.download,
        })),
      },
    })),
  }
})

import {
  createBackendDocument,
  deleteBackendDocument,
  setBackendDocumentArchived,
  updateBackendDocument,
  uploadBackendDocumentVersion,
} from "./documents"

const organizationId = "11111111-1111-4111-8111-111111111111"
const documentId = "22222222-2222-4222-8222-222222222222"
const operationId = "33333333-3333-4333-8333-333333333333"
const uniqueId = "44444444-4444-4444-8444-444444444444"

const input = {
  name: "Onboarding Pack",
  description: "",
  folder: "General",
  category: "Other",
  tags: [],
  customerId: null,
  taskId: null,
}

function documentFile(contents = "pdf contents"): File {
  return new File([contents], "onboarding-pack.pdf", { type: "application/pdf" })
}

const originalRandomUUIDDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID")

beforeAll(() => {
  Object.defineProperty(globalThis.crypto, "randomUUID", {
    configurable: true,
    value: mockState.randomUUID,
  })
})

afterAll(() => {
  if (originalRandomUUIDDescriptor) {
    Object.defineProperty(globalThis.crypto, "randomUUID", originalRandomUUIDDescriptor)
  } else {
    Reflect.deleteProperty(globalThis.crypto, "randomUUID")
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  mockState.rpcCalls = []
  mockState.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
    mockState.rpcCalls.push({ name, args })
    if (name.startsWith("begin_document_") || name === "request_document_deletion") {
      return { data: args?.p_operation_id ?? operationId, error: null }
    }
    return { data: null, error: null }
  })
  mockState.upload.mockResolvedValue({ data: null, error: null })
  mockState.remove.mockResolvedValue({ data: null, error: null })
  mockState.download.mockResolvedValue({ data: new Blob(["contents"]), error: null })
  mockState.randomUUID
    .mockReset()
    .mockReturnValueOnce(operationId)
    .mockReturnValueOnce(documentId)
    .mockReturnValueOnce(uniqueId)
})

describe("document lifecycle RPC integration", () => {
  it("rejects an empty file before registering an upload operation", async () => {
    await expect(
      createBackendDocument(organizationId, input, new File([], "empty.pdf")),
    ).rejects.toThrow("The selected file is empty.")

    expect(mockState.rpc).not.toHaveBeenCalled()
    expect(mockState.upload).not.toHaveBeenCalled()
  })

  it("registers the exact path, uploads the object, then commits metadata atomically", async () => {
    await expect(createBackendDocument(organizationId, input, documentFile())).resolves.toBeUndefined()

    const path = `${organizationId}/${documentId}/${uniqueId}-onboarding-pack.pdf`
    expect(mockState.rpcCalls).toEqual([
      {
        name: "begin_document_upload",
        args: expect.objectContaining({
          p_operation_id: operationId,
          p_organization_id: organizationId,
          p_document_id: documentId,
          p_storage_path: path,
          p_file_name: "onboarding-pack.pdf",
          p_mime_type: "application/pdf",
          p_size_bytes: documentFile().size,
          p_metadata: {
            display_name: "Onboarding Pack",
            description: null,
            folder: "General",
            category: "Other",
            tags: [],
            customer_id: null,
            task_id: null,
          },
        }),
      },
      {
        name: "complete_document_upload",
        args: { p_operation_id: operationId },
      },
    ])
    expect(mockState.upload).toHaveBeenCalledWith(path, expect.any(File), {
      contentType: "application/pdf",
      cacheControl: "3600",
      upsert: false,
    })
    expect(mockState.rpcCalls[0].name).toBe("begin_document_upload")
    expect(mockState.rpcCalls[1].name).toBe("complete_document_upload")
    expect(mockState.remove).not.toHaveBeenCalled()
  })

  it("schedules durable cleanup if the Storage upload fails", async () => {
    const uploadError = new Error("Storage temporarily unavailable")
    mockState.upload.mockResolvedValueOnce({ data: null, error: uploadError })

    await expect(createBackendDocument(organizationId, input, documentFile())).rejects.toBe(
      uploadError,
    )
    expect(mockState.rpcCalls.map((call) => call.name)).toEqual([
      "begin_document_upload",
      "abandon_document_upload",
    ])
    expect(mockState.rpcCalls[1].args).toMatchObject({
      p_operation_id: operationId,
      p_error: uploadError.message,
    })
    expect(mockState.rpcCalls.some((call) => call.name === "complete_document_upload")).toBe(false)
  })

  it("schedules cleanup if the atomic upload commit fails", async () => {
    const commitError = new Error("document transaction failed")
    mockState.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      mockState.rpcCalls.push({ name, args })
      if (name === "complete_document_upload") return { data: null, error: commitError }
      if (name.startsWith("begin_document_")) {
        return { data: args?.p_operation_id ?? operationId, error: null }
      }
      return { data: null, error: null }
    })

    await expect(createBackendDocument(organizationId, input, documentFile())).rejects.toBe(
      commitError,
    )
    expect(mockState.rpcCalls.map((call) => call.name)).toEqual([
      "begin_document_upload",
      "complete_document_upload",
      "complete_document_upload",
      "abandon_document_upload",
    ])
  })

  it("uses a server transaction for version numbering and metadata changes", async () => {
    mockState.randomUUID.mockReset().mockReturnValueOnce(operationId).mockReturnValueOnce(uniqueId)

    await expect(
      uploadBackendDocumentVersion(organizationId, documentId, documentFile("version 2")),
    ).resolves.toBeUndefined()

    expect(mockState.rpcCalls.map((call) => call.name)).toEqual([
      "begin_document_version_upload",
      "complete_document_version_upload",
    ])
    expect(mockState.rpcCalls[0].args).toMatchObject({
      p_operation_id: operationId,
      p_organization_id: organizationId,
      p_document_id: documentId,
      p_storage_path: `${organizationId}/${documentId}/${uniqueId}-onboarding-pack.pdf`,
    })
  })

  it("updates document metadata through the atomic database function", async () => {
    await updateBackendDocument(organizationId, documentId, input)

    expect(mockState.rpcCalls).toEqual([
      {
        name: "update_document_metadata",
        args: {
          p_organization_id: organizationId,
          p_document_id: documentId,
          p_metadata: {
            display_name: "Onboarding Pack",
            description: null,
            folder: "General",
            category: "Other",
            tags: [],
            customer_id: null,
            task_id: null,
          },
        },
      },
    ])
  })

  it("archives/restores through an atomic database function", async () => {
    await setBackendDocumentArchived(organizationId, documentId, true)

    expect(mockState.rpcCalls).toEqual([
      {
        name: "set_document_archived",
        args: {
          p_organization_id: organizationId,
          p_document_id: documentId,
          p_archived: true,
        },
      },
    ])
  })

  it("queues deletion and never directly deletes metadata or Storage objects", async () => {
    mockState.randomUUID.mockReset().mockReturnValueOnce(operationId)

    await expect(deleteBackendDocument(organizationId, documentId)).resolves.toBeUndefined()

    expect(mockState.rpcCalls).toEqual([
      {
        name: "request_document_deletion",
        args: {
          p_operation_id: operationId,
          p_organization_id: organizationId,
          p_document_id: documentId,
        },
      },
    ])
    expect(mockState.remove).not.toHaveBeenCalled()
    expect(mockState.upload).not.toHaveBeenCalled()
  })
})
