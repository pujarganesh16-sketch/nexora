import { z } from "zod"
import { getSupabaseClient } from "./client"

export const DOCUMENT_BUCKET = "nexora-documents"
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024

const metadataSchema = z.object({
  name: z.string().trim().min(1).max(180),
  description: z.string().trim().max(10000).default(""),
  folder: z.string().trim().min(1).max(120).default("General"),
  category: z.string().trim().min(1).max(50),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  customerId: z.string().uuid().nullable().optional(),
  taskId: z.string().uuid().nullable().optional(),
})

export type BackendDocumentInput = z.input<typeof metadataSchema>
export type BackendDocumentActivityKind =
  "Uploaded" | "Updated" | "Archived" | "Restored" | "New version"

export type BackendDocumentActivity = {
  id: string
  kind: BackendDocumentActivityKind
  detail: string
  createdAt: string
}

export type BackendDocumentVersion = {
  id: string
  versionNumber: number
  fileName: string
  mimeType: string
  size: number
  storagePath: string
  uploadedAt: string
}

export type BackendDocumentRecord = {
  id: string
  organizationId: string
  customerId: string | null
  taskId: string | null
  name: string
  description: string
  fileName: string
  mimeType: string
  size: number
  storagePath: string
  folder: string
  category: string
  tags: string[]
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  versions: BackendDocumentVersion[]
  activity: BackendDocumentActivity[]
}

type DocumentRow = {
  id: string
  organization_id: string
  customer_id: string | null
  task_id: string | null
  display_name: string
  file_name: string
  storage_path: string
  mime_type: string
  size_bytes: number | string
  folder: string
  category: string | null
  description: string | null
  tags: string[] | null
  archived_at: string | null
  created_at: string
  updated_at: string
  uploaded_by: string | null
}

type VersionRow = {
  id: string
  document_id: string
  version_number: number
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number | string
  created_at: string
}

type ActivityRow = {
  id: string
  entity_id: string | null
  action: string
  metadata: Record<string, unknown> | null
  created_at: string
}

const DOCUMENT_COLUMNS =
  "id,organization_id,customer_id,task_id,display_name,file_name,storage_path,mime_type,size_bytes,folder,category,description,tags,archived_at,created_at,updated_at,uploaded_by"

function assertUuid(value: string, label: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${label} must be a valid UUID.`)
  }
}

function createUuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  throw new Error("Secure UUID generation is unavailable in this browser.")
}

export function sanitizeDocumentFileName(value: string): string {
  const cleaned = value
    .normalize("NFKC")
    // oxlint-disable-next-line no-control-regex -- remove unsafe path and control characters.
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180)
  return cleaned || "document"
}

export function buildDocumentStoragePath(
  organizationId: string,
  documentId: string,
  fileName: string,
  uniqueId = createUuid(),
): string {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  assertUuid(uniqueId, "Storage object ID")
  return `${organizationId}/${documentId}/${uniqueId}-${sanitizeDocumentFileName(fileName)}`
}

function normalizeMetadata(input: BackendDocumentInput) {
  const parsed = metadataSchema.parse(input)
  return {
    display_name: parsed.name,
    description: parsed.description || null,
    folder: parsed.folder || "General",
    category: parsed.category,
    tags: [...new Set(parsed.tags)],
    customer_id: parsed.customerId || null,
    task_id: parsed.taskId || null,
  }
}

function mapActivity(row: ActivityRow): BackendDocumentActivity {
  const kindByAction: Record<string, BackendDocumentActivityKind> = {
    document_uploaded: "Uploaded",
    document_updated: "Updated",
    document_archived: "Archived",
    document_restored: "Restored",
    document_version_added: "New version",
  }
  const metadata = row.metadata ?? {}
  const kind = kindByAction[row.action] ?? "Updated"
  const detail =
    typeof metadata.detail === "string" ? metadata.detail : row.action.replace(/_/g, " ")
  return { id: row.id, kind, detail, createdAt: row.created_at }
}

function mapDocument(
  row: DocumentRow,
  versions: BackendDocumentVersion[],
  activity: BackendDocumentActivity[],
): BackendDocumentRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    customerId: row.customer_id,
    taskId: row.task_id,
    name: row.display_name,
    description: row.description ?? "",
    fileName: row.file_name,
    mimeType: row.mime_type,
    size: Number(row.size_bytes),
    storagePath: row.storage_path,
    folder: row.folder || "General",
    category: row.category || "Other",
    tags: row.tags ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    versions,
    activity,
  }
}

function validateFile(file: File): void {
  if (!(file instanceof Blob)) throw new Error("Choose a valid document file.")
  if (file.size <= 0) throw new Error("The selected file is empty.")
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error("Documents must be 25 MiB or smaller.")
  }
  if (file.name.length > 255) throw new Error("The file name is too long.")
}

async function uploadStorageObject(path: string, file: File): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(DOCUMENT_BUCKET)
    .upload(path, file, {
      contentType: file.type || "application/octet-stream",
      cacheControl: "3600",
      upsert: false,
    })
  if (error) throw error
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Requests durable cleanup after an upload/commit failure. If the commit actually
 * succeeded but its response was lost, the RPC sees `completed` and safely no-ops.
 */
async function scheduleFailedUploadCleanup(operationId: string, cause: unknown): Promise<void> {
  const { error } = await getSupabaseClient().rpc("abandon_document_upload", {
    p_operation_id: operationId,
    p_error: errorMessage(cause),
  })
  if (error) {
    throw new Error(
      `Document operation failed: ${errorMessage(cause)}. Cleanup could not be confirmed: ${errorMessage(error)}. The operation will also expire automatically if still pending.`,
    )
  }
}

/** Retries an ambiguous commit response once before scheduling cleanup. */
async function completeUploadOperation(
  operationId: string,
  functionName: "complete_document_upload" | "complete_document_version_upload",
): Promise<void> {
  const client = getSupabaseClient()
  const args = { p_operation_id: operationId }
  const firstAttempt = await client.rpc(functionName, args)
  if (!firstAttempt.error) return

  // The first request may have committed while its response was lost. The
  // database function is idempotent for a completed operation, so this retry
  // safely distinguishes that case from a transaction that never committed.
  const confirmationAttempt = await client.rpc(functionName, args)
  if (!confirmationAttempt.error) return

  await scheduleFailedUploadCleanup(operationId, confirmationAttempt.error)
  throw confirmationAttempt.error
}

/** Lists active organization-scoped document metadata, versions, and activity. */
export async function listBackendDocuments(
  organizationId: string,
): Promise<BackendDocumentRecord[]> {
  assertUuid(organizationId, "Organization ID")
  const client = getSupabaseClient()
  const { data, error } = await client
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("organization_id", organizationId)
    .is("deletion_requested_at", null)
    .order("updated_at", { ascending: false })
  if (error) throw error

  const rows = (data ?? []) as unknown as DocumentRow[]
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)

  const [versionResult, activityResult] = await Promise.all([
    client
      .from("document_versions")
      .select(
        "id,document_id,version_number,storage_path,file_name,mime_type,size_bytes,created_at",
      )
      .eq("organization_id", organizationId)
      .in("document_id", ids)
      .order("version_number", { ascending: true }),
    client
      .from("activity_events")
      .select("id,entity_id,action,metadata,created_at")
      .eq("organization_id", organizationId)
      .eq("entity_type", "document")
      .in("entity_id", ids)
      .order("created_at", { ascending: true }),
  ])
  if (versionResult.error) throw versionResult.error
  if (activityResult.error) throw activityResult.error

  const versionsByDocument = new Map<string, BackendDocumentVersion[]>()
  for (const row of (versionResult.data ?? []) as unknown as VersionRow[]) {
    const values = versionsByDocument.get(row.document_id) ?? []
    values.push({
      id: row.id,
      versionNumber: row.version_number,
      fileName: row.file_name,
      mimeType: row.mime_type,
      size: Number(row.size_bytes),
      storagePath: row.storage_path,
      uploadedAt: row.created_at,
    })
    versionsByDocument.set(row.document_id, values)
  }

  const activityByDocument = new Map<string, BackendDocumentActivity[]>()
  for (const row of (activityResult.data ?? []) as unknown as ActivityRow[]) {
    if (!row.entity_id) continue
    const values = activityByDocument.get(row.entity_id) ?? []
    values.push(mapActivity(row))
    activityByDocument.set(row.entity_id, values)
  }

  return rows.map((row) =>
    mapDocument(row, versionsByDocument.get(row.id) ?? [], activityByDocument.get(row.id) ?? []),
  )
}

/**
 * Registers the exact Storage path, uploads the object, then commits metadata and
 * activity atomically through a database RPC. Failed/abandoned uploads are retried
 * by the private cleanup worker.
 */
export async function createBackendDocument(
  organizationId: string,
  input: BackendDocumentInput,
  file: File,
): Promise<void> {
  assertUuid(organizationId, "Organization ID")
  validateFile(file)
  const metadata = normalizeMetadata(input)
  const operationId = createUuid()
  const documentId = createUuid()
  const storagePath = buildDocumentStoragePath(organizationId, documentId, file.name)
  const client = getSupabaseClient()

  const { data: registeredOperationId, error: beginError } = await client.rpc(
    "begin_document_upload",
    {
      p_operation_id: operationId,
      p_organization_id: organizationId,
      p_document_id: documentId,
      p_storage_path: storagePath,
      p_file_name: sanitizeDocumentFileName(file.name),
      p_mime_type: file.type || "application/octet-stream",
      p_size_bytes: file.size,
      p_metadata: metadata,
    },
  )
  if (beginError) throw beginError
  if (registeredOperationId !== operationId) {
    throw new Error("The document upload operation could not be registered.")
  }

  try {
    await uploadStorageObject(storagePath, file)
  } catch (cause) {
    await scheduleFailedUploadCleanup(operationId, cause)
    throw cause
  }

  await completeUploadOperation(operationId, "complete_document_upload")
}

/** Updates editable metadata and its activity event in one database transaction. */
export async function updateBackendDocument(
  organizationId: string,
  documentId: string,
  input: BackendDocumentInput,
): Promise<void> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const { error } = await getSupabaseClient().rpc("update_document_metadata", {
    p_organization_id: organizationId,
    p_document_id: documentId,
    p_metadata: normalizeMetadata(input),
  })
  if (error) throw error
}

/** Archives/restores a document and appends its activity atomically. */
export async function setBackendDocumentArchived(
  organizationId: string,
  documentId: string,
  archived: boolean,
): Promise<void> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const { error } = await getSupabaseClient().rpc("set_document_archived", {
    p_organization_id: organizationId,
    p_document_id: documentId,
    p_archived: archived,
  })
  if (error) throw error
}

/**
 * Uploads a new object under a registered operation. The commit RPC locks the
 * document row and allocates the next version number inside one transaction.
 */
export async function uploadBackendDocumentVersion(
  organizationId: string,
  documentId: string,
  file: File,
): Promise<void> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  validateFile(file)
  const operationId = createUuid()
  const newStoragePath = buildDocumentStoragePath(organizationId, documentId, file.name)
  const client = getSupabaseClient()

  const { data: registeredOperationId, error: beginError } = await client.rpc(
    "begin_document_version_upload",
    {
      p_operation_id: operationId,
      p_organization_id: organizationId,
      p_document_id: documentId,
      p_storage_path: newStoragePath,
      p_file_name: sanitizeDocumentFileName(file.name),
      p_mime_type: file.type || "application/octet-stream",
      p_size_bytes: file.size,
    },
  )
  if (beginError) throw beginError
  if (registeredOperationId !== operationId) {
    throw new Error("The document version upload operation could not be registered.")
  }

  try {
    await uploadStorageObject(newStoragePath, file)
  } catch (cause) {
    await scheduleFailedUploadCleanup(operationId, cause)
    throw cause
  }

  await completeUploadOperation(operationId, "complete_document_version_upload")
}

/** Downloads the current file or a historical version through authenticated Storage access. */
export async function downloadBackendDocumentFile(
  organizationId: string,
  documentId: string,
  versionId?: string,
): Promise<Blob> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const client = getSupabaseClient()

  const { data: document, error: documentError } = await client
    .from("documents")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", documentId)
    .is("deletion_requested_at", null)
    .maybeSingle()
  if (documentError) throw documentError
  if (!document) throw new Error("The document was not found in this workspace.")

  let storagePath: string
  if (versionId) {
    assertUuid(versionId, "Version ID")
    const { data, error } = await client
      .from("document_versions")
      .select("storage_path")
      .eq("organization_id", organizationId)
      .eq("document_id", documentId)
      .eq("id", versionId)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new Error("The requested document version was not found.")
    storagePath = data.storage_path
  } else {
    const { data, error } = await client
      .from("documents")
      .select("storage_path")
      .eq("organization_id", organizationId)
      .eq("id", documentId)
      .is("deletion_requested_at", null)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new Error("The document was not found in this workspace.")
    storagePath = data.storage_path
  }

  const { data, error } = await client.storage.from(DOCUMENT_BUCKET).download(storagePath)
  if (error) throw error
  return data
}

/**
 * Queues permanent deletion. Metadata remains hidden but intact until the worker
 * has removed every current and historical Storage object successfully.
 */
export async function deleteBackendDocument(
  organizationId: string,
  documentId: string,
): Promise<void> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const { data: operationId, error } = await getSupabaseClient().rpc("request_document_deletion", {
    p_operation_id: createUuid(),
    p_organization_id: organizationId,
    p_document_id: documentId,
  })
  if (error) throw error
  if (typeof operationId !== "string" || !operationId) {
    throw new Error("The document deletion request could not be queued.")
  }
}
