import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { BackendDocumentRecord } from "@/lib/backend/documents"
import type { DocumentRecord } from "./types"

const documentMocks = vi.hoisted(() => ({
  organizationId: null as string | null,
  backendConfigured: true,
  listLocal: vi.fn(),
  saveLocal: vi.fn(),
  removeLocal: vi.fn(),
  listCloud: vi.fn(),
  createCloud: vi.fn(),
  updateCloud: vi.fn(),
  archiveCloud: vi.fn(),
  deleteCloud: vi.fn(),
  downloadCloud: vi.fn(),
  uploadVersion: vi.fn(),
  createId: vi.fn(),
  customerContext: {
    customers: [] as Array<{ id: string; name: string; company: string }>,
    resolveBackendCustomerId: (_id: string) => null,
  },
  taskContext: {
    tasks: [] as Array<{ id: string; title: string }>,
    resolveBackendTaskId: (_id: string) => null,
  },
}))

vi.mock("./repository", () => ({
  listDocuments: documentMocks.listLocal,
  saveDocument: documentMocks.saveLocal,
  removeDocument: documentMocks.removeLocal,
  createDocumentId: documentMocks.createId,
}))

vi.mock("../../lib/backend/client", () => ({
  get backendConfigured() {
    return documentMocks.backendConfigured
  },
}))

vi.mock("../../lib/backend/documents", () => ({
  createBackendDocument: documentMocks.createCloud,
  deleteBackendDocument: documentMocks.deleteCloud,
  downloadBackendDocumentFile: documentMocks.downloadCloud,
  listBackendDocuments: documentMocks.listCloud,
  setBackendDocumentArchived: documentMocks.archiveCloud,
  updateBackendDocument: documentMocks.updateCloud,
  uploadBackendDocumentVersion: documentMocks.uploadVersion,
}))

vi.mock("../auth/backend-shell", () => ({
  useOptionalNexoraOrganization: () =>
    documentMocks.organizationId
      ? { activeMembership: { organization_id: documentMocks.organizationId } }
      : null,
}))

vi.mock("../customers/customers-provider", () => ({
  useCustomers: () => documentMocks.customerContext,
}))

vi.mock("../tasks/tasks-provider", () => ({
  useTasks: () => documentMocks.taskContext,
}))

import { DocumentsModule } from "./documents-module"

const organizationA = "11111111-1111-4111-8111-111111111111"
const organizationB = "22222222-2222-4222-8222-222222222222"
const documentA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const documentB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

function localDocument(name = "Legacy browser contract"): DocumentRecord {
  return {
    id: `local-${name}`,
    name,
    description: "Stored in browser IndexedDB",
    fileName: "legacy.pdf",
    mimeType: "application/pdf",
    size: 12,
    blob: new Blob(["local document"]),
    source: "local",
    folder: "Contracts",
    category: "Contracts",
    tags: ["legacy"],
    customerId: "",
    taskId: "",
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
    archivedAt: null,
    versions: [],
    activity: [],
  }
}

function cloudDocument(organizationId: string, id: string, name: string): BackendDocumentRecord {
  return {
    id,
    organizationId,
    customerId: null,
    taskId: null,
    name,
    description: "Workspace document",
    fileName: `${name}.pdf`,
    mimeType: "application/pdf",
    size: 15,
    storagePath: `${organizationId}/${id}/33333333-3333-4333-8333-333333333333-${name}.pdf`,
    folder: "Contracts",
    category: "Contracts",
    tags: [],
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-29T10:00:00.000Z",
    archivedAt: null,
    versions: [],
    activity: [],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function renderDocuments() {
  return render(<DocumentsModule />)
}

function setOrganization(view: ReturnType<typeof render>, organizationId: string) {
  documentMocks.organizationId = organizationId
  view.rerender(<DocumentsModule />)
}

beforeEach(() => {
  documentMocks.organizationId = organizationA
  documentMocks.backendConfigured = true
  documentMocks.listLocal.mockReset().mockResolvedValue([localDocument()])
  documentMocks.saveLocal.mockReset().mockResolvedValue(undefined)
  documentMocks.removeLocal.mockReset().mockResolvedValue(undefined)
  documentMocks.listCloud
    .mockReset()
    .mockResolvedValue([cloudDocument(organizationA, documentA, "A contract")])
  documentMocks.createCloud.mockReset().mockResolvedValue(undefined)
  documentMocks.updateCloud.mockReset().mockResolvedValue(undefined)
  documentMocks.archiveCloud.mockReset().mockResolvedValue(undefined)
  documentMocks.deleteCloud.mockReset().mockResolvedValue(undefined)
  documentMocks.downloadCloud.mockReset().mockResolvedValue(new Blob(["cloud document"]))
  documentMocks.uploadVersion.mockReset().mockResolvedValue(undefined)
  documentMocks.createId.mockReset().mockReturnValue("local-new-document")
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:document-preview"),
  })
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() })
})

describe("Documents organization isolation", () => {
  it("keeps browser documents out of the initial cloud list and offers a separate local view", async () => {
    const request = deferred<BackendDocumentRecord[]>()
    documentMocks.listCloud.mockReturnValue(request.promise)
    renderDocuments()

    expect(screen.getByRole("status")).toHaveTextContent("Loading workspace documents")
    expect(screen.queryByText("Legacy browser contract")).not.toBeInTheDocument()
    await waitFor(() => expect(documentMocks.listCloud).toHaveBeenCalledWith(organizationA))
    request.resolve([cloudDocument(organizationA, documentA, "A contract")])
    expect(await screen.findByText("A contract")).toBeInTheDocument()
    expect(screen.queryByText("Legacy browser contract")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Local-only documents on this browser" }))
    expect(await screen.findByText("Legacy browser contract")).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("not part of the active workspace")
    expect(documentMocks.saveLocal).not.toHaveBeenCalled()
    expect(documentMocks.removeLocal).not.toHaveBeenCalled()
  })

  it("shows cloud errors with retry and never substitutes local documents", async () => {
    documentMocks.listCloud
      .mockRejectedValueOnce(new Error("Workspace fetch failed"))
      .mockResolvedValueOnce([cloudDocument(organizationA, documentA, "A contract")])
    renderDocuments()

    expect(await screen.findByRole("alert")).toHaveTextContent("Workspace fetch failed")
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
    expect(screen.queryByText("Legacy browser contract")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("A contract")).toBeInTheDocument()
  })

  it("immediately masks organization A rows and preview when switching to B", async () => {
    const preview = deferred<Blob>()
    documentMocks.downloadCloud.mockReturnValue(preview.promise)
    const requestB = deferred<BackendDocumentRecord[]>()
    documentMocks.listCloud.mockImplementation((organizationId: string) =>
      organizationId === organizationA
        ? Promise.resolve([cloudDocument(organizationA, documentA, "A contract")])
        : requestB.promise,
    )
    const view = renderDocuments()
    const rowA = await screen.findByRole("row", { name: /A contract/ })
    fireEvent.click(within(rowA).getByRole("button", { name: "Preview A contract" }))
    await waitFor(() =>
      expect(documentMocks.downloadCloud).toHaveBeenCalledWith(organizationA, documentA),
    )

    setOrganization(view, organizationB)
    expect(screen.queryByText("A contract")).not.toBeInTheDocument()
    expect(screen.queryByRole("dialog", { name: "Preview A contract" })).not.toBeInTheDocument()
    requestB.resolve([cloudDocument(organizationB, documentB, "B contract")])
    expect(await screen.findByText("B contract")).toBeInTheDocument()
    preview.resolve(new Blob(["late A preview"]))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("ignores an organization A list response that resolves after B is active", async () => {
    const requestA = deferred<BackendDocumentRecord[]>()
    const requestB = deferred<BackendDocumentRecord[]>()
    documentMocks.listCloud.mockImplementation((organizationId: string) =>
      organizationId === organizationA ? requestA.promise : requestB.promise,
    )
    const view = renderDocuments()
    await waitFor(() => expect(documentMocks.listCloud).toHaveBeenCalledWith(organizationA))

    setOrganization(view, organizationB)
    await waitFor(() => expect(documentMocks.listCloud).toHaveBeenCalledWith(organizationB))
    requestB.resolve([cloudDocument(organizationB, documentB, "B contract")])
    expect(await screen.findByText("B contract")).toBeInTheDocument()
    requestA.resolve([cloudDocument(organizationA, documentA, "Late A contract")])
    await waitFor(() => expect(screen.queryByText("Late A contract")).not.toBeInTheDocument())
    expect(screen.getByText("B contract")).toBeInTheDocument()
  })

  it("masks the selected document details immediately when the organization changes", async () => {
    documentMocks.listCloud.mockImplementation((organizationId: string) =>
      Promise.resolve(
        organizationId === organizationA
          ? [cloudDocument(organizationA, documentA, "A contract")]
          : [cloudDocument(organizationB, documentB, "B contract")],
      ),
    )
    const view = renderDocuments()
    const rowA = await screen.findByRole("row", { name: /A contract/ })
    fireEvent.click(within(rowA).getByRole("button", { name: "A contract" }))
    expect(await screen.findByRole("dialog", { name: "A contract" })).toBeInTheDocument()

    setOrganization(view, organizationB)
    expect(screen.queryByRole("dialog", { name: "A contract" })).not.toBeInTheDocument()
    expect(screen.queryByText("A contract")).not.toBeInTheDocument()
    expect(await screen.findByText("B contract")).toBeInTheDocument()
  })

  it("ignores a cloud preview that resolves after switching to local-only documents", async () => {
    const preview = deferred<Blob>()
    documentMocks.downloadCloud.mockReturnValue(preview.promise)
    const view = renderDocuments()
    const rowA = await screen.findByRole("row", { name: /A contract/ })
    fireEvent.click(within(rowA).getByRole("button", { name: "Preview A contract" }))
    await waitFor(() =>
      expect(documentMocks.downloadCloud).toHaveBeenCalledWith(organizationA, documentA),
    )

    fireEvent.click(screen.getByRole("button", { name: "Local-only documents on this browser" }))
    expect(await screen.findByText("Legacy browser contract")).toBeInTheDocument()
    preview.resolve(new Blob(["late A preview"]))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(view.container).not.toHaveTextContent("A contract")
  })

  it("keeps stale upload completion out of the newly active organization's UI", async () => {
    const upload = deferred<void>()
    documentMocks.createCloud.mockReturnValue(upload.promise)
    documentMocks.listCloud.mockImplementation((organizationId: string) =>
      Promise.resolve(
        organizationId === organizationA
          ? []
          : [cloudDocument(organizationB, documentB, "B contract")],
      ),
    )
    const view = renderDocuments()
    await screen.findByText("Your document library is ready")
    fireEvent.click(screen.getByRole("button", { name: "Upload document" }))
    fireEvent.change(screen.getByLabelText("Choose a document file"), {
      target: { files: [new File(["file"], "upload.pdf", { type: "application/pdf" })] },
    })
    fireEvent.change(screen.getByLabelText("Document name"), { target: { value: "A upload" } })
    fireEvent.click(screen.getByRole("button", { name: "Save document" }))

    setOrganization(view, organizationB)
    expect(await screen.findByText("B contract")).toBeInTheDocument()
    upload.resolve()
    await waitFor(() => expect(screen.queryByText("A upload")).not.toBeInTheDocument())
    expect(documentMocks.saveLocal).not.toHaveBeenCalled()
  })

  it("does not let a stale delete completion replace the new workspace list", async () => {
    const deletion = deferred<void>()
    documentMocks.deleteCloud.mockReturnValue(deletion.promise)
    documentMocks.listCloud.mockImplementation((organizationId: string) =>
      Promise.resolve(
        organizationId === organizationA
          ? [cloudDocument(organizationA, documentA, "A contract")]
          : [cloudDocument(organizationB, documentB, "B contract")],
      ),
    )
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
    const view = renderDocuments()
    const rowA = await screen.findByRole("row", { name: /A contract/ })
    fireEvent.click(within(rowA).getByRole("button", { name: "Delete A contract" }))
    await waitFor(() =>
      expect(documentMocks.deleteCloud).toHaveBeenCalledWith(organizationA, documentA),
    )

    setOrganization(view, organizationB)
    expect(await screen.findByText("B contract")).toBeInTheDocument()
    deletion.resolve()
    await waitFor(() => expect(screen.getByText("B contract")).toBeInTheDocument())
    expect(screen.queryByText("A contract")).not.toBeInTheDocument()
    confirm.mockRestore()
  })

  it("preserves local listing and preview workflows when backend mode is disabled", async () => {
    documentMocks.backendConfigured = false
    documentMocks.organizationId = null
    renderDocuments()

    const row = await screen.findByRole("row", { name: /Legacy browser contract/ })
    expect(screen.queryByRole("button", { name: "Workspace documents" })).not.toBeInTheDocument()
    fireEvent.click(within(row).getByRole("button", { name: "Preview Legacy browser contract" }))
    expect(
      await screen.findByRole("dialog", { name: "Preview Legacy browser contract" }),
    ).toBeInTheDocument()
    expect(documentMocks.listCloud).not.toHaveBeenCalled()
    expect(documentMocks.saveLocal).not.toHaveBeenCalled()
  })

  it("renders a distinct empty workspace and local legacy state", async () => {
    documentMocks.listLocal.mockResolvedValue([])
    documentMocks.listCloud.mockResolvedValue([])
    renderDocuments()

    expect(await screen.findByText("Your document library is ready")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Local-only documents on this browser" }))
    expect(await screen.findByText("No local-only browser documents")).toBeInTheDocument()
    expect(screen.getByText(/No documents are imported automatically/)).toBeInTheDocument()
  })
})
