$ErrorActionPreference = 'Stop'
Set-Location 'C:\Users\pujar\business-operations-platform'

$servicePath = '.\src\lib\backend\documents.ts'
$migrationPath = '.\supabase\migrations\202612280001_documents_metadata.sql'
$testPath = '.\src\lib\backend\documents.test.ts'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = ".\_backups\documents-stage1-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null

if (Test-Path -LiteralPath $migrationPath) {
    throw "Migration already exists: $migrationPath. Nothing was overwritten."
}
if (Test-Path -LiteralPath $servicePath) {
    Copy-Item -LiteralPath $servicePath -Destination (Join-Path $backupDir 'documents.ts') -Force
}
if (Test-Path -LiteralPath $testPath) {
    Copy-Item -LiteralPath $testPath -Destination (Join-Path $backupDir 'documents.test.ts') -Force
}

$service = @'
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
  | "Uploaded"
  | "Updated"
  | "Archived"
  | "Restored"
  | "New version"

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
  const detail = typeof metadata.detail === "string" ? metadata.detail : row.action.replace(/_/g, " ")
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

async function getActorId(): Promise<string | null> {
  const { data, error } = await getSupabaseClient().auth.getUser()
  if (error) throw error
  return data.user?.id ?? null
}

async function appendDocumentActivity(
  organizationId: string,
  documentId: string,
  action: string,
  detail: string,
  actorId?: string | null,
): Promise<void> {
  const actor = actorId === undefined ? await getActorId() : actorId
  const { error } = await getSupabaseClient().from("activity_events").insert({
    organization_id: organizationId,
    actor_id: actor,
    entity_type: "document",
    entity_id: documentId,
    action,
    metadata: { detail },
  })
  if (error) throw error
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
  const { error } = await getSupabaseClient().storage.from(DOCUMENT_BUCKET).upload(path, file, {
    contentType: file.type || "application/octet-stream",
    cacheControl: "3600",
    upsert: false,
  })
  if (error) throw error
}

async function removeStorageObjects(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const storage = getSupabaseClient().storage.from(DOCUMENT_BUCKET)
  for (let index = 0; index < paths.length; index += 100) {
    const { error } = await storage.remove(paths.slice(index, index + 100))
    if (error) throw error
  }
}

/** Lists organization-scoped document metadata, versions, and activity without downloading file bodies. */
export async function listBackendDocuments(
  organizationId: string,
): Promise<BackendDocumentRecord[]> {
  assertUuid(organizationId, "Organization ID")
  const client = getSupabaseClient()
  const { data, error } = await client
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("organization_id", organizationId)
    .order("updated_at", { ascending: false })
  if (error) throw error

  const rows = (data ?? []) as unknown as DocumentRow[]
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)

  const [versionResult, activityResult] = await Promise.all([
    client
      .from("document_versions")
      .select("id,document_id,version_number,storage_path,file_name,mime_type,size_bytes,created_at")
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
    mapDocument(
      row,
      versionsByDocument.get(row.id) ?? [],
      activityByDocument.get(row.id) ?? [],
    ),
  )
}

/** Uploads a new file, creates its metadata row, and records its initial activity. */
export async function createBackendDocument(
  organizationId: string,
  input: BackendDocumentInput,
  file: File,
): Promise<BackendDocumentRecord> {
  assertUuid(organizationId, "Organization ID")
  validateFile(file)
  const metadata = normalizeMetadata(input)
  const client = getSupabaseClient()
  const actorId = await getActorId()
  const documentId = createUuid()
  const storagePath = buildDocumentStoragePath(organizationId, documentId, file.name)

  await uploadStorageObject(storagePath, file)
  const { data, error } = await client
    .from("documents")
    .insert({
      id: documentId,
      organization_id: organizationId,
      ...metadata,
      file_name: sanitizeDocumentFileName(file.name),
      storage_path: storagePath,
      mime_type: file.type || "application/octet-stream",
      size_bytes: file.size,
      uploaded_by: actorId,
    })
    .select(DOCUMENT_COLUMNS)
    .single()

  if (error || !data) {
    await removeStorageObjects([storagePath]).catch(() => undefined)
    throw error ?? new Error("The document metadata could not be created.")
  }

  try {
    await appendDocumentActivity(
      organizationId,
      documentId,
      "document_uploaded",
      `Uploaded ${file.name}.`,
      actorId,
    )
  } catch (cause) {
    await client.from("documents").delete().eq("organization_id", organizationId).eq("id", documentId)
    await removeStorageObjects([storagePath]).catch(() => undefined)
    throw cause
  }

  const rows = await listBackendDocuments(organizationId)
  const created = rows.find((row) => row.id === documentId)
  if (!created) throw new Error("The document was uploaded but could not be reloaded.")
  return created
}

/** Updates editable metadata while leaving the stored file and versions untouched. */
export async function updateBackendDocument(
  organizationId: string,
  documentId: string,
  input: BackendDocumentInput,
): Promise<BackendDocumentRecord> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const metadata = normalizeMetadata(input)
  const { data, error } = await getSupabaseClient()
    .from("documents")
    .update({ ...metadata, updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", documentId)
    .select("id")
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error("The document was not found in this workspace.")
  await appendDocumentActivity(organizationId, documentId, "document_updated", "Document details were updated.")
  const rows = await listBackendDocuments(organizationId)
  const updated = rows.find((row) => row.id === documentId)
  if (!updated) throw new Error("The document was updated but could not be reloaded.")
  return updated
}

/** Archives or restores a document without deleting its stored files. */
export async function setBackendDocumentArchived(
  organizationId: string,
  documentId: string,
  archived: boolean,
): Promise<BackendDocumentRecord> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const archivedAt = archived ? new Date().toISOString() : null
  const { data, error } = await getSupabaseClient()
    .from("documents")
    .update({ archived_at: archivedAt, updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", documentId)
    .select("id")
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error("The document was not found in this workspace.")
  await appendDocumentActivity(
    organizationId,
    documentId,
    archived ? "document_archived" : "document_restored",
    archived ? "Document archived." : "Document restored to the active library.",
  )
  const rows = await listBackendDocuments(organizationId)
  const updated = rows.find((row) => row.id === documentId)
  if (!updated) throw new Error("The document status was changed but could not be reloaded.")
  return updated
}

/** Stores the previous current file as a version, then makes the new upload current. */
export async function uploadBackendDocumentVersion(
  organizationId: string,
  documentId: string,
  file: File,
): Promise<BackendDocumentRecord> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  validateFile(file)
  const client = getSupabaseClient()
  const { data: currentData, error: currentError } = await client
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("id", documentId)
    .maybeSingle()
  if (currentError) throw currentError
  if (!currentData) throw new Error("The document was not found in this workspace.")
  const current = currentData as unknown as DocumentRow

  const { data: versionData, error: versionError } = await client
    .from("document_versions")
    .select("version_number")
    .eq("organization_id", organizationId)
    .eq("document_id", documentId)
    .order("version_number", { ascending: false })
    .limit(1)
  if (versionError) throw versionError
  const versionNumber = ((versionData?.[0]?.version_number as number | undefined) ?? 0) + 1
  const newStoragePath = buildDocumentStoragePath(organizationId, documentId, file.name)
  const actorId = await getActorId()

  await uploadStorageObject(newStoragePath, file)
  const { data: savedVersion, error: saveVersionError } = await client
    .from("document_versions")
    .insert({
      organization_id: organizationId,
      document_id: documentId,
      version_number: versionNumber,
      storage_path: current.storage_path,
      file_name: current.file_name,
      mime_type: current.mime_type,
      size_bytes: current.size_bytes,
      uploaded_by: actorId,
    })
    .select("id")
    .single()
  if (saveVersionError || !savedVersion) {
    await removeStorageObjects([newStoragePath]).catch(() => undefined)
    throw saveVersionError ?? new Error("The previous document version could not be recorded.")
  }

  const { error: updateError } = await client
    .from("documents")
    .update({
      storage_path: newStoragePath,
      file_name: sanitizeDocumentFileName(file.name),
      mime_type: file.type || "application/octet-stream",
      size_bytes: file.size,
      uploaded_by: actorId,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("id", documentId)
  if (updateError) {
    await client.from("document_versions").delete().eq("organization_id", organizationId).eq("id", savedVersion.id)
    await removeStorageObjects([newStoragePath]).catch(() => undefined)
    throw updateError
  }

  try {
    await appendDocumentActivity(
      organizationId,
      documentId,
      "document_version_added",
      `Uploaded a new version: ${file.name}.`,
      actorId,
    )
  } catch (cause) {
    await client.from("documents").update({
      storage_path: current.storage_path,
      file_name: current.file_name,
      mime_type: current.mime_type,
      size_bytes: current.size_bytes,
      uploaded_by: current.uploaded_by,
    }).eq("organization_id", organizationId).eq("id", documentId)
    await client.from("document_versions").delete().eq("organization_id", organizationId).eq("id", savedVersion.id)
    await removeStorageObjects([newStoragePath]).catch(() => undefined)
    throw cause
  }

  const rows = await listBackendDocuments(organizationId)
  const updated = rows.find((row) => row.id === documentId)
  if (!updated) throw new Error("The new version was uploaded but could not be reloaded.")
  return updated
}

/** Downloads the current file or a specific historical version through authenticated Storage access. */
export async function downloadBackendDocumentFile(
  organizationId: string,
  documentId: string,
  versionId?: string,
): Promise<Blob> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const client = getSupabaseClient()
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
      .maybeSingle()
    if (error) throw error
    if (!data) throw new Error("The document was not found in this workspace.")
    storagePath = data.storage_path
  }

  const { data, error } = await client.storage.from(DOCUMENT_BUCKET).download(storagePath)
  if (error) throw error
  return data
}

/** Deletes metadata first, then cleans up all current and historical Storage objects. */
export async function deleteBackendDocument(
  organizationId: string,
  documentId: string,
): Promise<void> {
  assertUuid(organizationId, "Organization ID")
  assertUuid(documentId, "Document ID")
  const client = getSupabaseClient()
  const { data: document, error: documentError } = await client
    .from("documents")
    .select("storage_path")
    .eq("organization_id", organizationId)
    .eq("id", documentId)
    .maybeSingle()
  if (documentError) throw documentError
  if (!document) throw new Error("The document was not found in this workspace.")

  const { data: versions, error: versionsError } = await client
    .from("document_versions")
    .select("storage_path")
    .eq("organization_id", organizationId)
    .eq("document_id", documentId)
  if (versionsError) throw versionsError
  const paths = [document.storage_path, ...(versions ?? []).map((row) => row.storage_path)]

  const { data: deleted, error: deleteError } = await client
    .from("documents")
    .delete()
    .eq("organization_id", organizationId)
    .eq("id", documentId)
    .select("id")
    .maybeSingle()
  if (deleteError) throw deleteError
  if (!deleted) throw new Error("The document could not be deleted.")

  const { error: activityDeleteError } = await client
    .from("activity_events")
    .delete()
    .eq("organization_id", organizationId)
    .eq("entity_type", "document")
    .eq("entity_id", documentId)

  let storageCleanupFailed = false
  try {
    await removeStorageObjects(paths)
  } catch {
    storageCleanupFailed = true
  }
  if (activityDeleteError || storageCleanupFailed) {
    throw new Error("The document record was deleted, but some related activity or stored files could not be cleaned up.")
  }
}
'@

$tests = @'
import { describe, expect, it } from "vitest"
import { buildDocumentStoragePath, sanitizeDocumentFileName } from "./documents"

const organizationId = "11111111-1111-4111-8111-111111111111"
const documentId = "22222222-2222-4222-8222-222222222222"
const uniqueId = "33333333-3333-4333-8333-333333333333"

describe("document storage paths", () => {
  it("sanitizes path separators and control characters in uploaded file names", () => {
    const result = sanitizeDocumentFileName("agreement/ final\n.pdf")
    expect(result).toBe("agreement_ final_.pdf")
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
'@

$migration = @'
begin;

-- Add UI metadata fields to the existing Documents table.
-- Existing records receive their original file name and the General folder.
alter table public.documents
  add column if not exists display_name text,
  add column if not exists folder text;

update public.documents
set display_name = coalesce(nullif(btrim(display_name), ''), file_name),
    folder = coalesce(nullif(btrim(folder), ''), 'General')
where display_name is null
   or btrim(display_name) = ''
   or folder is null
   or btrim(folder) = '';

alter table public.documents
  alter column display_name set not null,
  alter column folder set default 'General',
  alter column folder set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'documents_display_name_length_check'
      and conrelid = 'public.documents'::regclass
  ) then
    alter table public.documents
      add constraint documents_display_name_length_check
      check (char_length(btrim(display_name)) between 1 and 180);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'documents_folder_length_check'
      and conrelid = 'public.documents'::regclass
  ) then
    alter table public.documents
      add constraint documents_folder_length_check
      check (char_length(btrim(folder)) between 1 and 120);
  end if;
end;
$$;

create index if not exists documents_org_folder_idx
  on public.documents (organization_id, folder);

commit;
'@

# Write UTF-8 without a BOM so SQL and TypeScript start cleanly.
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText((Join-Path (Get-Location) $servicePath), $service, $utf8NoBom)
[System.IO.File]::WriteAllText((Join-Path (Get-Location) $migrationPath), $migration, $utf8NoBom)
[System.IO.File]::WriteAllText((Join-Path (Get-Location) $testPath), $tests, $utf8NoBom)

Write-Host "`n========== DOCUMENTS STAGE 1 FILES CREATED ==========" -ForegroundColor Green
Get-Item $servicePath, $migrationPath, $testPath | Select-Object FullName, Length | Format-Table -AutoSize
Write-Host "Backup directory: $backupDir" -ForegroundColor Cyan

Write-Host "`nFormatting the new backend service..." -ForegroundColor Yellow
npx prettier --write $servicePath $testPath
if ($LASTEXITCODE -ne 0) { throw 'Prettier failed.' }

$checks = @(
    @{ Name = 'TypeScript'; Command = 'npm run typecheck' },
    @{ Name = 'Unit tests'; Command = 'npm run test' },
    @{ Name = 'Lint'; Command = 'npm run lint' },
    @{ Name = 'Production build'; Command = 'npm run build' }
)

$checkResults = @()
foreach ($check in $checks) {
    Write-Host "`n========== $($check.Name) ==========" -ForegroundColor Cyan
    if ($check.Command -eq 'npm run typecheck') { & npm run typecheck }
    elseif ($check.Command -eq 'npm run test') { & npm run test }
    elseif ($check.Command -eq 'npm run lint') { & npm run lint }
    elseif ($check.Command -eq 'npm run build') { & npm run build }
    $exitCode = $LASTEXITCODE
    $checkResults += [PSCustomObject]@{
        Check = $check.Name
        ExitCode = $exitCode
        Result = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
    }
}

Write-Host "`n========== STAGE 1 VALIDATION SUMMARY ==========" -ForegroundColor Green
$checkResults | Format-Table -AutoSize
Write-Host "`nIMPORTANT: The SQL migration has only been created locally. It has NOT been applied to Supabase." -ForegroundColor Yellow
Write-Host "Review and apply supabase\migrations\202612280001_documents_metadata.sql in the Supabase SQL Editor before enabling the cloud service." -ForegroundColor Yellow
