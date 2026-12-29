import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react"
import {
  Archive,
  ArrowDownToLine,
  Clock3,
  Download,
  Eye,
  FileText,
  FolderOpen,
  History,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import { createDocumentId, listDocuments, removeDocument, saveDocument } from "./repository"
import {
  documentCategories,
  type DocumentActivity,
  type DocumentCategory,
  type DocumentRecord,
} from "./types"
import { useCustomers } from "../customers/customers-provider"
import { useTasks } from "../tasks/tasks-provider"
import { useOptionalNexoraOrganization } from "../auth/backend-shell"
import { backendConfigured } from "../../lib/backend/client"
import {
  createBackendDocument,
  deleteBackendDocument,
  downloadBackendDocumentFile,
  listBackendDocuments,
  setBackendDocumentArchived,
  updateBackendDocument,
  uploadBackendDocumentVersion,
  type BackendDocumentInput,
  type BackendDocumentRecord,
} from "../../lib/backend/documents"

type DialogKind = "upload" | "edit" | "details" | "preview" | null

type DocumentForm = {
  name: string
  description: string
  folder: string
  category: DocumentCategory
  tags: string
  customerId: string
  taskId: string
}

const emptyForm: DocumentForm = {
  name: "",
  description: "",
  folder: "General",
  category: "Other",
  tags: "",
  customerId: "",
  taskId: "",
}

const controlClass =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
const buttonClass =
  "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
const primaryButtonClass = `${buttonClass} bg-primary text-primary-foreground shadow-sm hover:bg-primary/90`
const secondaryButtonClass = `${buttonClass} border border-border bg-background text-foreground hover:bg-muted`
const subtleButtonClass = `${buttonClass} text-muted-foreground hover:bg-muted hover:text-foreground`

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** index
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Unknown date"
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
}

function makeActivity(kind: DocumentActivity["kind"], detail: string): DocumentActivity {
  return { id: createDocumentId(), kind, detail, createdAt: new Date().toISOString() }
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function mapBackendDocument(
  record: BackendDocumentRecord,
  resolveLocalCustomerId: (remoteId: string) => string,
  resolveLocalTaskId: (remoteId: string) => string,
): DocumentRecord {
  const category = documentCategories.includes(record.category as DocumentCategory)
    ? (record.category as DocumentCategory)
    : "Other"
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    fileName: record.fileName,
    mimeType: record.mimeType,
    size: record.size,
    blob: null,
    source: "cloud",
    organizationId: record.organizationId,
    storagePath: record.storagePath,
    folder: record.folder,
    category,
    tags: record.tags,
    customerId: record.customerId ? resolveLocalCustomerId(record.customerId) : "",
    taskId: record.taskId ? resolveLocalTaskId(record.taskId) : "",
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    archivedAt: record.archivedAt,
    versions: record.versions.map((version) => ({
      id: version.id,
      fileName: version.fileName,
      mimeType: version.mimeType,
      size: version.size,
      uploadedAt: version.uploadedAt,
      blob: null,
      storagePath: version.storagePath,
      versionNumber: version.versionNumber,
    })),
    activity: record.activity.map((item) => ({ ...item })),
  }
}

function getFileKind(mimeType: string): string {
  if (mimeType === "application/pdf") return "PDF"
  if (mimeType.startsWith("image/")) return "Image"
  if (mimeType.includes("word") || mimeType.includes("document")) return "Document"
  if (mimeType.includes("sheet") || mimeType.includes("excel")) return "Spreadsheet"
  return "File"
}

export function DocumentsModule() {
  const [cloudDocuments, setCloudDocuments] = useState<DocumentRecord[]>([])
  const [localDocuments, setLocalDocuments] = useState<DocumentRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [localLoading, setLocalLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [localError, setLocalError] = useState("")
  const [activeView, setActiveView] = useState<"workspace" | "local">("workspace")
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [selectedDocument, setSelectedDocument] = useState<DocumentRecord | null>(null)
  const [form, setForm] = useState<DocumentForm>(emptyForm)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [search, setSearch] = useState("")
  const [folderFilter, setFolderFilter] = useState("All folders")
  const [categoryFilter, setCategoryFilter] = useState("All categories")
  const [sortBy, setSortBy] = useState("updated")
  const [showArchived, setShowArchived] = useState(false)
  const [previewUrl, setPreviewUrl] = useState("")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const versionInputRef = useRef<HTMLInputElement>(null)
  const organizationContext = useOptionalNexoraOrganization()
  const organizationId = organizationContext?.activeMembership.organization_id ?? null
  const backendEnabled = backendConfigured && Boolean(organizationId)
  const scopeKey = backendEnabled ? organizationId : null
  const customerContext = useCustomers()
  const taskContext = useTasks()
  const [stateScope, setStateScope] = useState<string | null>(scopeKey)
  const scopeEpoch = useRef(0)
  const viewEpoch = useRef(0)
  const listGeneration = useRef(0)
  const activeScope = useRef<string | null>(scopeKey)
  const scopeMatches = stateScope === scopeKey
  const isLocalView = !backendEnabled || activeView === "local"
  const documents = scopeMatches ? (isLocalView ? localDocuments : cloudDocuments) : []
  const currentLoading = !scopeMatches || (isLocalView ? localLoading : loading)
  const currentError = scopeMatches ? (isLocalView ? error || localError : error) : ""
  const currentDialog = scopeMatches ? dialog : null
  const currentSelectedDocument = scopeMatches ? selectedDocument : null
  const currentPreviewUrl = scopeMatches ? previewUrl : ""

  function captureScopeOperation() {
    return { scope: scopeKey, epoch: scopeEpoch.current, viewEpoch: viewEpoch.current }
  }

  function isScopeOperationCurrent(operation: {
    scope: string | null
    epoch: number
    viewEpoch: number
  }) {
    return (
      operation.scope === activeScope.current &&
      operation.epoch === scopeEpoch.current &&
      operation.viewEpoch === viewEpoch.current
    )
  }

  const customers = useMemo(
    () =>
      customerContext.customers.map((item) => ({
        id: item.id,
        label: item.name,
        secondary: item.company,
      })),
    [customerContext.customers],
  )

  const tasks = useMemo(
    () => taskContext.tasks.map((item) => ({ id: item.id, label: item.title })),
    [taskContext.tasks],
  )

  const mapCloudDocument = useCallback(
    (record: BackendDocumentRecord) =>
      mapBackendDocument(
        record,
        (remoteId) =>
          customerContext.customers.find(
            (item) => customerContext.resolveBackendCustomerId(item.id) === remoteId,
          )?.id ?? remoteId,
        (remoteId) =>
          taskContext.tasks.find((item) => taskContext.resolveBackendTaskId(item.id) === remoteId)
            ?.id ?? remoteId,
      ),
    [
      customerContext.customers,
      customerContext.resolveBackendCustomerId,
      taskContext.tasks,
      taskContext.resolveBackendTaskId,
    ],
  )

  const refreshDocuments = useCallback(async () => {
    if (activeScope.current !== scopeKey) return
    const request = ++listGeneration.current
    const epoch = scopeEpoch.current
    const isCurrent = () =>
      request === listGeneration.current &&
      epoch === scopeEpoch.current &&
      activeScope.current === scopeKey

    setLocalLoading(true)
    setLocalError("")
    if (backendEnabled) {
      setLoading(true)
      setError("")
    }

    if (backendEnabled && organizationId) {
      void listDocuments()
        .then((rows) => {
          if (!isCurrent()) return
          setLocalDocuments(rows.map((record) => ({ ...record, source: "local" as const })))
        })
        .catch((cause: unknown) => {
          if (isCurrent()) {
            setLocalError(
              cause instanceof Error ? cause.message : "Unable to load local browser documents.",
            )
          }
        })
        .finally(() => {
          if (isCurrent()) setLocalLoading(false)
        })

      try {
        const remoteRows = await listBackendDocuments(organizationId)
        if (!isCurrent()) return
        setCloudDocuments(
          remoteRows
            .filter((record) => record.organizationId === organizationId)
            .map(mapCloudDocument),
        )
        setError("")
      } catch (cause) {
        if (!isCurrent()) return
        setCloudDocuments([])
        setError(cause instanceof Error ? cause.message : "Unable to load the workspace documents.")
      } finally {
        if (isCurrent()) setLoading(false)
      }
      return
    }

    try {
      const localRows = await listDocuments()
      if (!isCurrent()) return
      setLocalDocuments(localRows.map((record) => ({ ...record, source: "local" as const })))
      setError("")
    } catch (cause) {
      if (isCurrent()) {
        setError(cause instanceof Error ? cause.message : "Unable to load the document library.")
      }
    } finally {
      if (isCurrent()) {
        setLoading(false)
        setLocalLoading(false)
      }
    }
  }, [backendEnabled, organizationId, mapCloudDocument, scopeKey])

  useLayoutEffect(() => {
    activeScope.current = scopeKey
    setStateScope(scopeKey)
    setCloudDocuments([])
    setError("")
    setLocalError("")
    setLoading(backendEnabled)
    setActiveView("workspace")
    setSelectedDocument(null)
    setSelectedFile(null)
    setDialog(null)
    setPreviewUrl("")
    setSaving(false)
    return () => {
      scopeEpoch.current += 1
      listGeneration.current += 1
    }
  }, [scopeKey, backendEnabled])

  useEffect(() => {
    void refreshDocuments()
  }, [refreshDocuments])

  useEffect(() => {
    if (!previewUrl) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const folders = useMemo(() => {
    return [
      ...new Set(
        documents
          .filter((item) => !item.archivedAt)
          .map((item) => item.folder)
          .filter(Boolean),
      ),
    ].sort()
  }, [documents])

  const visibleDocuments = useMemo(() => {
    const query = search.trim().toLowerCase()
    return documents
      .filter((item) => (showArchived ? Boolean(item.archivedAt) : !item.archivedAt))
      .filter((item) => folderFilter === "All folders" || item.folder === folderFilter)
      .filter((item) => categoryFilter === "All categories" || item.category === categoryFilter)
      .filter((item) => {
        if (!query) return true
        const customer = customers.find((entry) => entry.id === item.customerId)
        const task = tasks.find((entry) => entry.id === item.taskId)
        return [
          item.name,
          item.description,
          item.fileName,
          item.folder,
          item.category,
          ...item.tags,
          customer?.label,
          task?.label,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query))
      })
      .sort((a, b) => {
        if (sortBy === "name") return a.name.localeCompare(b.name)
        if (sortBy === "size") return b.size - a.size
        return b.updatedAt.localeCompare(a.updatedAt)
      })
  }, [documents, search, folderFilter, categoryFilter, sortBy, showArchived, customers, tasks])

  const activeDocuments = documents.filter((item) => !item.archivedAt)
  const archivedCount = documents.length - activeDocuments.length
  const storageBytes = documents.reduce(
    (sum, item) =>
      sum + item.size + item.versions.reduce((versionSum, version) => versionSum + version.size, 0),
    0,
  )

  function openUpload() {
    setSelectedDocument(null)
    setSelectedFile(null)
    setForm(emptyForm)
    setError("")
    setDialog("upload")
  }

  function changeView(view: "workspace" | "local") {
    viewEpoch.current += 1
    setActiveView(view)
    setSelectedDocument(null)
    setSelectedFile(null)
    setDialog(null)
    setPreviewUrl("")
    setError("")
    setLocalError("")
  }

  function openEdit(record: DocumentRecord) {
    setSelectedDocument(record)
    setSelectedFile(null)
    setForm({
      name: record.name,
      description: record.description,
      folder: record.folder,
      category: record.category,
      tags: record.tags.join(", "),
      customerId: record.customerId,
      taskId: record.taskId,
    })
    setError("")
    setDialog("edit")
  }

  function openDetails(record: DocumentRecord) {
    setSelectedDocument(record)
    setDialog("details")
  }

  async function handleDownload(
    record: DocumentRecord,
    version?: DocumentRecord["versions"][number],
  ) {
    const operation = captureScopeOperation()
    try {
      let blob: Blob | null = null
      if (record.source === "cloud") {
        if (!backendEnabled || !organizationId || record.organizationId !== organizationId) {
          throw new Error("The document does not belong to the active workspace.")
        }
        blob = await downloadBackendDocumentFile(organizationId, record.id, version?.id)
      } else {
        blob = version ? version.blob : record.blob
      }
      if (!isScopeOperationCurrent(operation)) return
      if (!blob) throw new Error("The document file is unavailable.")
      downloadBlob(blob, version?.fileName ?? record.fileName)
    } catch (cause) {
      if (isScopeOperationCurrent(operation)) {
        setError(cause instanceof Error ? cause.message : "Unable to download the document.")
      }
    }
  }

  async function openPreview(record: DocumentRecord) {
    const operation = captureScopeOperation()
    try {
      let blob: Blob | null
      if (record.source === "cloud") {
        if (!backendEnabled || !organizationId || record.organizationId !== organizationId) {
          throw new Error("The document does not belong to the active workspace.")
        }
        blob = await downloadBackendDocumentFile(organizationId, record.id)
      } else {
        blob = record.blob
      }
      if (!isScopeOperationCurrent(operation)) return
      if (!blob) throw new Error("The document file is unavailable.")
      const url = URL.createObjectURL(blob)
      if (!isScopeOperationCurrent(operation)) {
        URL.revokeObjectURL(url)
        return
      }
      setPreviewUrl(url)
      setSelectedDocument(record)
      setDialog("preview")
    } catch (cause) {
      if (isScopeOperationCurrent(operation)) {
        setError(cause instanceof Error ? cause.message : "Unable to preview the document.")
      }
    }
  }

  function closePreview() {
    setDialog(null)
    setSelectedDocument(null)
    setPreviewUrl("")
  }

  function getBackendMetadata(): BackendDocumentInput {
    const customerId = form.customerId
      ? customerContext.resolveBackendCustomerId(form.customerId)
      : null
    const taskId = form.taskId ? taskContext.resolveBackendTaskId(form.taskId) : null
    if (form.customerId && !customerId) {
      throw new Error(
        "The selected customer is not linked to this workspace yet. Import or refresh the customer first.",
      )
    }
    if (form.taskId && !taskId) {
      throw new Error(
        "The selected task is not linked to this workspace yet. Refresh or import the task first.",
      )
    }
    return {
      name: form.name.trim(),
      description: form.description.trim(),
      folder: form.folder.trim() || "General",
      category: form.category,
      tags: [
        ...new Set(
          form.tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ],
      customerId,
      taskId,
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form.name.trim()) {
      setError("Enter a document name.")
      return
    }
    if (dialog === "upload" && !selectedFile) {
      setError("Choose a file to upload.")
      return
    }

    const operation = captureScopeOperation()
    setSaving(true)
    setError("")
    try {
      const now = new Date().toISOString()
      const tags = [
        ...new Set(
          form.tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ]
      if (dialog === "edit" && selectedDocument) {
        if (selectedDocument.source === "cloud") {
          if (
            !backendEnabled ||
            !organizationId ||
            selectedDocument.organizationId !== organizationId
          ) {
            throw new Error("The document does not belong to the active workspace.")
          }
          await updateBackendDocument(organizationId, selectedDocument.id, getBackendMetadata())
        } else {
          const updated: DocumentRecord = {
            ...selectedDocument,
            name: form.name.trim(),
            description: form.description.trim(),
            folder: form.folder.trim() || "General",
            category: form.category,
            tags,
            customerId: form.customerId,
            taskId: form.taskId,
            updatedAt: now,
            activity: [
              ...selectedDocument.activity,
              makeActivity("Updated", "Document details were updated."),
            ],
          }
          await saveDocument(updated)
        }
      } else if (dialog === "upload" && selectedFile) {
        if (backendEnabled && organizationId && activeView === "workspace") {
          await createBackendDocument(organizationId, getBackendMetadata(), selectedFile)
        } else {
          const record: DocumentRecord = {
            id: createDocumentId(),
            name: form.name.trim(),
            description: form.description.trim(),
            fileName: selectedFile.name,
            mimeType: selectedFile.type || "application/octet-stream",
            size: selectedFile.size,
            blob: selectedFile,
            source: "local",
            folder: form.folder.trim() || "General",
            category: form.category,
            tags,
            customerId: form.customerId,
            taskId: form.taskId,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            versions: [],
            activity: [makeActivity("Uploaded", `Uploaded ${selectedFile.name}.`)],
          }
          await saveDocument(record)
        }
      }
      if (!isScopeOperationCurrent(operation)) return
      setDialog(null)
      setSelectedDocument(null)
      setSelectedFile(null)
      await refreshDocuments()
    } catch (cause) {
      if (isScopeOperationCurrent(operation)) {
        setError(cause instanceof Error ? cause.message : "The document could not be saved.")
      }
    } finally {
      if (isScopeOperationCurrent(operation)) setSaving(false)
    }
  }

  async function handleArchive(record: DocumentRecord) {
    const operation = captureScopeOperation()
    const archived = Boolean(record.archivedAt)
    try {
      if (record.source === "cloud") {
        if (!backendEnabled || !organizationId || record.organizationId !== organizationId) {
          throw new Error("The document does not belong to the active workspace.")
        }
        await setBackendDocumentArchived(organizationId, record.id, !archived)
      } else {
        const updated: DocumentRecord = {
          ...record,
          archivedAt: archived ? null : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          activity: [
            ...record.activity,
            makeActivity(
              archived ? "Restored" : "Archived",
              archived ? "Document restored to the active library." : "Document archived.",
            ),
          ],
        }
        await saveDocument(updated)
        if (isScopeOperationCurrent(operation) && selectedDocument?.id === record.id) {
          setSelectedDocument(updated)
        }
      }
      if (!isScopeOperationCurrent(operation)) return
      await refreshDocuments()
    } catch (cause) {
      if (isScopeOperationCurrent(operation)) {
        setError(cause instanceof Error ? cause.message : "Unable to update document status.")
      }
    }
  }

  async function handleDelete(record: DocumentRecord) {
    const confirmed = window.confirm(
      `Permanently delete â€œ${record.name}â€ and its version history?`,
    )
    if (!confirmed) return
    const operation = captureScopeOperation()
    try {
      if (record.source === "cloud") {
        if (!backendEnabled || !organizationId || record.organizationId !== organizationId) {
          throw new Error("The document does not belong to the active workspace.")
        }
        await deleteBackendDocument(organizationId, record.id)
      } else {
        await removeDocument(record.id)
      }
      if (!isScopeOperationCurrent(operation)) return
      setDialog(null)
      setSelectedDocument(null)
      await refreshDocuments()
    } catch (cause) {
      if (isScopeOperationCurrent(operation)) {
        setError(cause instanceof Error ? cause.message : "Unable to delete the document.")
      }
    }
  }

  async function handleNewVersion(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file || !selectedDocument) return
    const operation = captureScopeOperation()
    setSaving(true)
    setError("")
    try {
      if (selectedDocument.source === "cloud") {
        if (
          !backendEnabled ||
          !organizationId ||
          selectedDocument.organizationId !== organizationId
        ) {
          throw new Error("The document does not belong to the active workspace.")
        }
        await uploadBackendDocumentVersion(organizationId, selectedDocument.id, file)
        if (!isScopeOperationCurrent(operation)) return
        const refreshedRows = await listBackendDocuments(organizationId)
        if (!isScopeOperationCurrent(operation)) return
        const refreshed = refreshedRows.find(
          (item) => item.id === selectedDocument.id && item.organizationId === organizationId,
        )
        if (refreshed) {
          setCloudDocuments(
            refreshedRows
              .filter((item) => item.organizationId === organizationId)
              .map(mapCloudDocument),
          )
          setSelectedDocument(mapCloudDocument(refreshed))
        }
      } else {
        if (!selectedDocument.blob)
          throw new Error("The current local document file is unavailable.")
        const previousVersion = {
          id: createDocumentId(),
          fileName: selectedDocument.fileName,
          mimeType: selectedDocument.mimeType,
          size: selectedDocument.size,
          uploadedAt: new Date().toISOString(),
          blob: selectedDocument.blob,
        }
        const updated: DocumentRecord = {
          ...selectedDocument,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          blob: file,
          updatedAt: new Date().toISOString(),
          versions: [...selectedDocument.versions, previousVersion],
          activity: [
            ...selectedDocument.activity,
            makeActivity("New version", `Uploaded a new version: ${file.name}.`),
          ],
        }
        await saveDocument(updated)
        await refreshDocuments()
        if (isScopeOperationCurrent(operation)) setSelectedDocument(updated)
      }
    } catch (cause) {
      if (isScopeOperationCurrent(operation)) {
        setError(cause instanceof Error ? cause.message : "Unable to upload a new version.")
      }
    } finally {
      if (isScopeOperationCurrent(operation)) setSaving(false)
      event.target.value = ""
    }
  }

  const linkedLabel = (customerId: string, taskId: string) => {
    const customer = customers.find((item) => item.id === customerId)
    const task = tasks.find((item) => item.id === taskId)
    return [customer?.label, task?.label].filter(Boolean).join(" · ") || "—"
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">
            <FolderOpen className="size-4" />
            {backendEnabled && activeView === "local"
              ? "Local browser storage"
              : "Business workspace"}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Documents</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Keep business files organized, connected to work, and easy to find.
          </p>
        </div>
        <button className={primaryButtonClass} onClick={openUpload} type="button">
          <Upload className="size-4" />
          {backendEnabled && activeView === "local" ? "Upload local document" : "Upload document"}
        </button>
      </div>

      {backendEnabled && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Document source"
        >
          <button
            aria-pressed={activeView === "workspace"}
            className={`${secondaryButtonClass} ${activeView === "workspace" ? "border-primary text-primary" : ""}`}
            onClick={() => changeView("workspace")}
            type="button"
          >
            Workspace documents
          </button>
          <button
            aria-pressed={activeView === "local"}
            className={`${secondaryButtonClass} ${activeView === "local" ? "border-primary text-primary" : ""}`}
            onClick={() => changeView("local")}
            type="button"
          >
            Local-only documents on this browser
          </button>
        </div>
      )}

      {currentError && (
        <div
          className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
          role="alert"
        >
          <span>{currentError}</span>
          <button
            className={secondaryButtonClass}
            onClick={() => void refreshDocuments()}
            type="button"
          >
            Retry
          </button>
        </div>
      )}

      {backendEnabled && activeView === "local" && (
        <p className="text-sm text-muted-foreground" role="status">
          These documents are stored only in this browser and are not part of the active workspace.
          No documents are imported automatically.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Active documents", value: activeDocuments.length.toString(), icon: FileText },
          { label: "Folders", value: folders.length.toString(), icon: FolderOpen },
          { label: "Archived", value: archivedCount.toString(), icon: Archive },
          { label: "Library storage", value: formatBytes(storageBytes), icon: ArrowDownToLine },
        ].map((item) => {
          const Icon = item.icon
          return (
            <div className="rounded-xl border border-border bg-card p-4 shadow-sm" key={item.label}>
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium">{item.label}</span>
                <Icon className="size-4" />
              </div>
              <p className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
                {item.value}
              </p>
            </div>
          )
        })}
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative min-w-0 flex-1 lg:max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              aria-label="Search documents"
              className={`${controlClass} pl-9`}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search documents, tags or linked work..."
              value={search}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by folder"
              className={`${controlClass} w-auto min-w-36`}
              onChange={(event) => setFolderFilter(event.target.value)}
              value={folderFilter}
            >
              <option>All folders</option>
              {folders.map((folder) => (
                <option key={folder}>{folder}</option>
              ))}
            </select>
            <select
              aria-label="Filter by category"
              className={`${controlClass} w-auto min-w-40`}
              onChange={(event) => setCategoryFilter(event.target.value)}
              value={categoryFilter}
            >
              <option>All categories</option>
              {documentCategories.map((category) => (
                <option key={category}>{category}</option>
              ))}
            </select>
            <select
              aria-label="Sort documents"
              className={`${controlClass} w-auto min-w-40`}
              onChange={(event) => setSortBy(event.target.value)}
              value={sortBy}
            >
              <option value="updated">Recently updated</option>
              <option value="name">Name A–Z</option>
              <option value="size">Largest file</option>
            </select>
            <label className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted-foreground">
              <input
                checked={showArchived}
                className="size-4 accent-primary"
                onChange={(event) => setShowArchived(event.target.checked)}
                type="checkbox"
              />
              Archived
            </label>
          </div>
        </div>

        {currentLoading ? (
          <div className="p-10 text-center text-sm text-muted-foreground" role="status">
            {isLocalView ? "Loading local browser documents…" : "Loading workspace documents…"}
          </div>
        ) : visibleDocuments.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <FolderOpen className="size-7" />
            </div>
            <h2 className="text-base font-semibold text-foreground">
              {currentError
                ? isLocalView
                  ? "Local documents are unavailable"
                  : "Workspace documents are unavailable"
                : documents.length > 0
                  ? "No documents match these filters"
                  : backendEnabled && activeView === "local"
                    ? "No local-only browser documents"
                    : "Your document library is ready"}
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {currentError
                ? "Retry the document request. Local browser records remain separate from workspace documents."
                : documents.length > 0
                  ? "Try a different search, folder or category."
                  : backendEnabled && activeView === "local"
                    ? "No unscoped browser documents are available. Uploading here stores a local-only document."
                    : "Upload contracts, invoices, reports and other business files to keep everything organized."}
            </p>
            {!currentError && documents.length === 0 && (
              <button className={`${primaryButtonClass} mt-5`} onClick={openUpload} type="button">
                <Plus className="size-4" />
                {backendEnabled && activeView === "local"
                  ? "Upload a local-only document"
                  : "Upload your first document"}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table
              aria-label="Documents register"
              className="w-full min-w-[850px] text-left text-sm"
            >
              <thead className="bg-muted/40 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-3">Document</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Folder</th>
                  <th className="px-4 py-3">Linked to</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleDocuments.map((record) => (
                  <tr className="group hover:bg-muted/25" key={record.id}>
                    <td className="px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/5 text-primary">
                          <FileText className="size-5" />
                        </div>
                        <div className="min-w-0">
                          <button
                            className="max-w-full truncate text-left font-medium text-foreground hover:text-primary hover:underline"
                            onClick={() => openDetails(record)}
                            type="button"
                          >
                            {record.name}
                          </button>
                          <p className="truncate text-xs text-muted-foreground">
                            {record.fileName} · {getFileKind(record.mimeType)}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                        {record.category}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{record.folder}</td>
                    <td className="max-w-48 truncate px-4 py-3 text-muted-foreground">
                      {linkedLabel(record.customerId, record.taskId)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {formatDate(record.updatedAt)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                      {formatBytes(record.size)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {(record.mimeType.startsWith("image/") ||
                          record.mimeType === "application/pdf") && (
                          <button
                            aria-label={`Preview ${record.name}`}
                            className={`${subtleButtonClass} size-9 p-0`}
                            onClick={() => void openPreview(record)}
                            title="Preview"
                            type="button"
                          >
                            <Eye className="size-4" />
                          </button>
                        )}
                        <button
                          aria-label={`Download ${record.name}`}
                          className={`${subtleButtonClass} size-9 p-0`}
                          onClick={() => void handleDownload(record)}
                          title="Download"
                          type="button"
                        >
                          <Download className="size-4" />
                        </button>
                        <button
                          aria-label={`Edit ${record.name}`}
                          className={`${subtleButtonClass} size-9 p-0`}
                          onClick={() => openEdit(record)}
                          title="Edit"
                          type="button"
                        >
                          <Pencil className="size-4" />
                        </button>
                        <button
                          aria-label={`${record.archivedAt ? "Restore" : "Archive"} ${record.name}`}
                          className={`${subtleButtonClass} size-9 p-0`}
                          onClick={() => void handleArchive(record)}
                          title={record.archivedAt ? "Restore" : "Archive"}
                          type="button"
                        >
                          {record.archivedAt ? (
                            <ArrowDownToLine className="size-4" />
                          ) : (
                            <Archive className="size-4" />
                          )}
                        </button>
                        <button
                          aria-label={`Delete ${record.name}`}
                          className={`${subtleButtonClass} size-9 p-0 hover:text-destructive`}
                          onClick={() => void handleDelete(record)}
                          title="Delete"
                          type="button"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {currentDialog === "upload" || currentDialog === "edit" ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/45 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null)
          }}
        >
          <section
            aria-labelledby="document-form-title"
            aria-modal="true"
            className="my-auto max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl"
            role="dialog"
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground" id="document-form-title">
                  {currentDialog === "upload" ? "Upload document" : "Edit document details"}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Organize the file and connect it to related business work.
                </p>
              </div>
              <button
                aria-label="Close dialog"
                className={`${subtleButtonClass} size-9 p-0`}
                onClick={() => setDialog(null)}
                type="button"
              >
                <X className="size-4" />
              </button>
            </div>
            <form className="space-y-4" onSubmit={(event) => void handleFormSubmit(event)}>
              {currentDialog === "upload" && (
                <label className="flex cursor-pointer flex-col items-center rounded-xl border border-dashed border-border bg-muted/20 px-5 py-7 text-center hover:bg-muted/40">
                  <Upload className="mb-2 size-6 text-muted-foreground" />
                  <span className="text-sm font-medium text-foreground">
                    {selectedFile ? selectedFile.name : "Choose a document file"}
                  </span>
                  <span className="mt-1 text-xs text-muted-foreground">
                    PDF, images, Office documents, CSV or text files
                  </span>
                  <input
                    aria-label="Choose a document file"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null
                      setSelectedFile(file)
                      if (file && !form.name)
                        setForm((current) => ({
                          ...current,
                          name: file.name.replace(/\.[^.]+$/, ""),
                        }))
                    }}
                    ref={fileInputRef}
                    type="file"
                  />
                </label>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium text-foreground sm:col-span-2">
                  Document name
                  <input
                    aria-label="Document name"
                    className={controlClass}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, name: event.target.value }))
                    }
                    placeholder="e.g. Master service agreement"
                    value={form.name}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium text-foreground">
                  Category
                  <select
                    aria-label="Document category"
                    className={controlClass}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        category: event.target.value as DocumentCategory,
                      }))
                    }
                    value={form.category}
                  >
                    {documentCategories.map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-medium text-foreground">
                  Folder
                  <input
                    aria-label="Document folder"
                    className={controlClass}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, folder: event.target.value }))
                    }
                    placeholder="General"
                    value={form.folder}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium text-foreground sm:col-span-2">
                  Description
                  <textarea
                    aria-label="Document description"
                    className="min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) =>
                      setForm((current) => ({ ...current, description: event.target.value }))
                    }
                    placeholder="Add context about this document..."
                    value={form.description}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium text-foreground sm:col-span-2">
                  Tags
                  <input
                    aria-label="Document tags"
                    className={controlClass}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, tags: event.target.value }))
                    }
                    placeholder="legal, renewal, 2026"
                    value={form.tags}
                  />
                  <span className="text-xs font-normal text-muted-foreground">
                    Separate tags with commas.
                  </span>
                </label>
                <label className="space-y-1.5 text-sm font-medium text-foreground">
                  Link customer
                  <select
                    aria-label="Link customer"
                    className={controlClass}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, customerId: event.target.value }))
                    }
                    value={form.customerId}
                  >
                    <option value="">No customer</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.label}
                        {customer.secondary ? ` · ${customer.secondary}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-medium text-foreground">
                  Link task
                  <select
                    aria-label="Link task"
                    className={controlClass}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, taskId: event.target.value }))
                    }
                    value={form.taskId}
                  >
                    <option value="">No task</option>
                    {tasks.map((task) => (
                      <option key={task.id} value={task.id}>
                        {task.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {error && (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <button
                  className={secondaryButtonClass}
                  onClick={() => setDialog(null)}
                  type="button"
                >
                  Cancel
                </button>
                <button className={primaryButtonClass} disabled={saving} type="submit">
                  {saving
                    ? "Saving…"
                    : currentDialog === "upload"
                      ? "Save document"
                      : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {currentDialog === "details" && currentSelectedDocument ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/45 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null)
          }}
        >
          <section
            aria-labelledby="document-details-title"
            aria-modal="true"
            className="my-auto max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl"
            role="dialog"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground" id="document-details-title">
                  {currentSelectedDocument.name}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {currentSelectedDocument.fileName} · {formatBytes(currentSelectedDocument.size)}
                </p>
              </div>
              <button
                aria-label="Close dialog"
                className={`${subtleButtonClass} size-9 p-0`}
                onClick={() => setDialog(null)}
                type="button"
              >
                <X className="size-4" />
              </button>
            </div>
            {currentSelectedDocument.description && (
              <p className="mt-4 text-sm text-muted-foreground">
                {currentSelectedDocument.description}
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {currentSelectedDocument.tags.map((tag) => (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground"
                  key={tag}
                >
                  <Tag className="size-3" />
                  {tag}
                </span>
              ))}
            </div>
            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <History className="size-4" /> Version history
                </h3>
                <div className="space-y-2">
                  {currentSelectedDocument.versions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No previous versions.</p>
                  ) : (
                    currentSelectedDocument.versions.map((version, index) => (
                      <div
                        className="flex items-center justify-between gap-2 rounded-lg border border-border p-3"
                        key={version.id}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium">
                            Version {index + 1} · {version.fileName}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(version.uploadedAt)} · {formatBytes(version.size)}
                          </p>
                        </div>
                        <button
                          aria-label={`Download version ${index + 1}`}
                          className={`${subtleButtonClass} size-8 p-0`}
                          onClick={() => void handleDownload(currentSelectedDocument, version)}
                          type="button"
                        >
                          <Download className="size-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
              <div>
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <Clock3 className="size-4" /> Activity
                </h3>
                <div className="max-h-56 space-y-3 overflow-y-auto">
                  {[...currentSelectedDocument.activity].reverse().map((item) => (
                    <div className="border-l-2 border-primary/20 pl-3" key={item.id}>
                      <p className="text-xs font-medium text-foreground">{item.kind}</p>
                      <p className="text-xs text-muted-foreground">{item.detail}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {formatDate(item.createdAt)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <input
              aria-label="Upload new document version"
              className="hidden"
              onChange={(event) => void handleNewVersion(event)}
              ref={versionInputRef}
              type="file"
            />
            <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <button
                className={secondaryButtonClass}
                onClick={() => versionInputRef.current?.click()}
                type="button"
              >
                <Upload className="size-4" /> New version
              </button>
              <button
                className={secondaryButtonClass}
                onClick={() => openEdit(currentSelectedDocument)}
                type="button"
              >
                <Pencil className="size-4" /> Edit details
              </button>
              <button
                className={primaryButtonClass}
                onClick={() => void handleDownload(currentSelectedDocument)}
                type="button"
              >
                <Download className="size-4" /> Download
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {currentDialog === "preview" && currentSelectedDocument ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closePreview()
          }}
        >
          <section
            aria-label={`Preview ${currentSelectedDocument.name}`}
            aria-modal="true"
            className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-card shadow-2xl"
            role="dialog"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{currentSelectedDocument.name}</p>
                <p className="text-xs text-muted-foreground">{currentSelectedDocument.fileName}</p>
              </div>
              <div className="flex gap-2">
                <button
                  className={secondaryButtonClass}
                  onClick={() => void handleDownload(currentSelectedDocument)}
                  type="button"
                >
                  <Download className="size-4" /> Download
                </button>
                <button
                  aria-label="Close preview"
                  className={`${subtleButtonClass} size-9 p-0`}
                  onClick={closePreview}
                  type="button"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/50 p-3">
              {currentSelectedDocument.mimeType.startsWith("image/") ? (
                <img
                  alt={currentSelectedDocument.name}
                  className="max-h-full max-w-full object-contain"
                  src={currentPreviewUrl}
                />
              ) : (
                <iframe
                  className="h-full min-h-[65vh] w-full rounded-lg bg-white"
                  src={currentPreviewUrl}
                  title={`PDF preview: ${currentSelectedDocument.name}`}
                />
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}
