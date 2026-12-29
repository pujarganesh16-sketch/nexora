import {
  useEffect,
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

function readLocalArray<T>(key: string): T[] {
  try {
    const value = localStorage.getItem(key)
    if (!value) return []
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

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

function getFileKind(mimeType: string): string {
  if (mimeType === "application/pdf") return "PDF"
  if (mimeType.startsWith("image/")) return "Image"
  if (mimeType.includes("word") || mimeType.includes("document")) return "Document"
  if (mimeType.includes("sheet") || mimeType.includes("excel")) return "Spreadsheet"
  return "File"
}

export function DocumentsModule() {
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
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

  const customers = useMemo(() => {
    return readLocalArray<{ id: string; name: string; company?: string }>("nexora.customers.v1")
      .filter((item) => typeof item.id === "string" && typeof item.name === "string")
      .map((item) => ({ id: item.id, label: item.name, secondary: item.company }))
  }, [])

  const tasks = useMemo(() => {
    return readLocalArray<{ id: string; title: string }>("nexora.tasks.v1")
      .filter((item) => typeof item.id === "string" && typeof item.title === "string")
      .map((item) => ({ id: item.id, label: item.title }))
  }, [])

  const refreshDocuments = useCallback(async () => {
    try {
      setError("")
      const rows = await listDocuments()
      setDocuments(rows)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load the document library.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshDocuments()
  }, [refreshDocuments])

  useEffect(() => {
    if (dialog === "preview" && selectedDocument) {
      const url = URL.createObjectURL(selectedDocument.blob)
      setPreviewUrl(url)
      return () => {
        URL.revokeObjectURL(url)
      }
    }
    setPreviewUrl("")
    return undefined
  }, [dialog, selectedDocument])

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

  function openPreview(record: DocumentRecord) {
    setSelectedDocument(record)
    setDialog("preview")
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
      } else if (dialog === "upload" && selectedFile) {
        const record: DocumentRecord = {
          id: createDocumentId(),
          name: form.name.trim(),
          description: form.description.trim(),
          fileName: selectedFile.name,
          mimeType: selectedFile.type || "application/octet-stream",
          size: selectedFile.size,
          blob: selectedFile,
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
      setDialog(null)
      setSelectedDocument(null)
      setSelectedFile(null)
      await refreshDocuments()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The document could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  async function handleArchive(record: DocumentRecord) {
    const archived = Boolean(record.archivedAt)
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
    try {
      await saveDocument(updated)
      await refreshDocuments()
      if (selectedDocument?.id === record.id) setSelectedDocument(updated)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update document status.")
    }
  }

  async function handleDelete(record: DocumentRecord) {
    const confirmed = window.confirm(`Permanently delete “${record.name}” and its version history?`)
    if (!confirmed) return
    try {
      await removeDocument(record.id)
      setDialog(null)
      setSelectedDocument(null)
      await refreshDocuments()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete the document.")
    }
  }

  async function handleNewVersion(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file || !selectedDocument) return
    try {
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
      setSelectedDocument(updated)
      await refreshDocuments()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to upload a new version.")
    } finally {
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
            <FolderOpen className="size-4" /> Business workspace
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Documents</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Keep business files organized, connected to work, and easy to find.
          </p>
        </div>
        <button className={primaryButtonClass} onClick={openUpload} type="button">
          <Upload className="size-4" /> Upload document
        </button>
      </div>

      {error && (
        <div
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </div>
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

        {loading ? (
          <div className="p-10 text-center text-sm text-muted-foreground">
            Loading document library…
          </div>
        ) : visibleDocuments.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <FolderOpen className="size-7" />
            </div>
            <h2 className="text-base font-semibold text-foreground">
              {documents.length === 0
                ? "Your document library is ready"
                : "No documents match these filters"}
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {documents.length === 0
                ? "Upload contracts, invoices, reports and other business files to keep everything organized."
                : "Try a different search, folder or category."}
            </p>
            {documents.length === 0 && (
              <button className={`${primaryButtonClass} mt-5`} onClick={openUpload} type="button">
                <Plus className="size-4" /> Upload your first document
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
                            onClick={() => openPreview(record)}
                            title="Preview"
                            type="button"
                          >
                            <Eye className="size-4" />
                          </button>
                        )}
                        <button
                          aria-label={`Download ${record.name}`}
                          className={`${subtleButtonClass} size-9 p-0`}
                          onClick={() => downloadBlob(record.blob, record.fileName)}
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

      {dialog === "upload" || dialog === "edit" ? (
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
                  {dialog === "upload" ? "Upload document" : "Edit document details"}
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
              {dialog === "upload" && (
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
                  {saving ? "Saving…" : dialog === "upload" ? "Save document" : "Save changes"}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {dialog === "details" && selectedDocument ? (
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
                  {selectedDocument.name}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {selectedDocument.fileName} · {formatBytes(selectedDocument.size)}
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
            {selectedDocument.description && (
              <p className="mt-4 text-sm text-muted-foreground">{selectedDocument.description}</p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {selectedDocument.tags.map((tag) => (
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
                  {selectedDocument.versions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No previous versions.</p>
                  ) : (
                    selectedDocument.versions.map((version, index) => (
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
                          onClick={() => downloadBlob(version.blob, version.fileName)}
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
                  {[...selectedDocument.activity].reverse().map((item) => (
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
                onClick={() => openEdit(selectedDocument)}
                type="button"
              >
                <Pencil className="size-4" /> Edit details
              </button>
              <button
                className={primaryButtonClass}
                onClick={() => downloadBlob(selectedDocument.blob, selectedDocument.fileName)}
                type="button"
              >
                <Download className="size-4" /> Download
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {dialog === "preview" && selectedDocument ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null)
          }}
        >
          <section
            aria-label={`Preview ${selectedDocument.name}`}
            aria-modal="true"
            className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-card shadow-2xl"
            role="dialog"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{selectedDocument.name}</p>
                <p className="text-xs text-muted-foreground">{selectedDocument.fileName}</p>
              </div>
              <div className="flex gap-2">
                <button
                  className={secondaryButtonClass}
                  onClick={() => downloadBlob(selectedDocument.blob, selectedDocument.fileName)}
                  type="button"
                >
                  <Download className="size-4" /> Download
                </button>
                <button
                  aria-label="Close preview"
                  className={`${subtleButtonClass} size-9 p-0`}
                  onClick={() => setDialog(null)}
                  type="button"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/50 p-3">
              {selectedDocument.mimeType.startsWith("image/") ? (
                <img
                  alt={selectedDocument.name}
                  className="max-h-full max-w-full object-contain"
                  src={previewUrl}
                />
              ) : (
                <iframe
                  className="h-full min-h-[65vh] w-full rounded-lg bg-white"
                  src={previewUrl}
                  title={`PDF preview: ${selectedDocument.name}`}
                />
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}
