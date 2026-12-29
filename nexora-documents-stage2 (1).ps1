$ErrorActionPreference = 'Stop'
Set-Location 'C:\Users\pujar\business-operations-platform'

$modulePath = '.\src\components\documents\documents-module.tsx'
$typesPath = '.\src\components\documents\types.ts'
$tasksProviderPath = '.\src\components\tasks\tasks-provider.tsx'
$backendShellPath = '.\src\components\auth\backend-shell.tsx'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = ".\_backups\documents-stage2-$stamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null

$required = @(
  $modulePath,
  $typesPath,
  $tasksProviderPath,
  $backendShellPath,
  '.\src\lib\backend\documents.ts',
  '.\supabase\migrations\202612280001_documents_metadata.sql'
)
foreach ($path in $required) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Required Stage 1 file is missing: $path" }
}

# Refuse to patch a source tree that has already been integrated or differs
# materially from the audited source. All edits are prepared in memory first.
$module = [System.IO.File]::ReadAllText((Resolve-Path $modulePath))
$types = [System.IO.File]::ReadAllText((Resolve-Path $typesPath))
$tasksProvider = [System.IO.File]::ReadAllText((Resolve-Path $tasksProviderPath))
$backendShell = [System.IO.File]::ReadAllText((Resolve-Path $backendShellPath))
$service = [System.IO.File]::ReadAllText((Resolve-Path '.\src\lib\backend\documents.ts'))

$schemaVerified = Read-Host "Did the Supabase verification SELECT return both display_name and folder columns? Type YES to continue"
if ($schemaVerified -cne 'YES') {
  throw 'Stage 2 stopped safely. Verify display_name and folder in Supabase first; no application files were changed.'
}

function Replace-RegexOnce {
  param(
    [string]$Text,
    [string]$Pattern,
    [string]$Replacement,
    [string]$Label
  )
  $matches = [regex]::Matches($Text, $Pattern, [System.Text.RegularExpressions.RegexOptions]::Singleline)
  if ($matches.Count -ne 1) {
    throw "Expected exactly one source match for '$Label'; found $($matches.Count). No files were written."
  }
  $match = $matches[0]
  for ($groupIndex = $match.Groups.Count - 1; $groupIndex -ge 1; $groupIndex--) {
    $Replacement = $Replacement.Replace('$' + $groupIndex, $match.Groups[$groupIndex].Value)
  }
  return $Text.Substring(0, $match.Index) + $Replacement + $Text.Substring($match.Index + $match.Length)
}

function Replace-TextOnce {
  param([string]$Text, [string]$Find, [string]$Replacement, [string]$Label)
  $first = $Text.IndexOf($Find, [System.StringComparison]::Ordinal)
  if ($first -lt 0) { throw "Could not find '$Label'. No files were written." }
  if ($Text.IndexOf($Find, $first + $Find.Length, [System.StringComparison]::Ordinal) -ge 0) {
    throw "Found multiple occurrences for '$Label'. No files were written."
  }
  return $Text.Substring(0, $first) + $Replacement + $Text.Substring($first + $Find.Length)
}

# Verify the service surface that this UI integration calls.
$serviceExports = @(
  'listBackendDocuments', 'createBackendDocument', 'updateBackendDocument',
  'setBackendDocumentArchived', 'uploadBackendDocumentVersion',
  'downloadBackendDocumentFile', 'deleteBackendDocument'
)
foreach ($name in $serviceExports) {
  if ($service -notmatch "export async function\s+$name\s*\(") {
    throw "The Stage 1 document service is missing expected export '$name'. No files were written."
  }
}

# Extend the existing application model to represent remote files whose bytes
# are deliberately not downloaded during a document-list request.
$versionTypeReplacement = @'
$1blob: Blob | null
  storagePath?: string
  versionNumber?: number$2
'@
$documentTypeReplacement = @'
$1blob: Blob | null
  source?: "local" | "cloud"
  organizationId?: string
  storagePath?: string$2
'@
$types = Replace-RegexOnce $types '(?m)(export type DocumentVersion = \{\s*id: string\s*fileName: string\s*mimeType: string\s*size: number\s*uploadedAt: string\s*)blob: Blob(\s*\})' $versionTypeReplacement 'DocumentVersion blob type'
$types = Replace-RegexOnce $types '(?m)(export type DocumentRecord = \{[\s\S]*?\s*)blob: Blob(\s*folder: string)' $documentTypeReplacement 'DocumentRecord blob type'

# Add a safe optional organization hook so the module also works in local-only mode.
if ($backendShell -notmatch 'useOptionalNexoraOrganization') {
  $backendShell = $backendShell.TrimEnd() + @'


// Optional variant for modules that also support local-only development mode.
export function useOptionalNexoraOrganization(): OrganizationContextValue | null {
  return useContext(OrganizationContext)
}
'@
}

# Expose the remote task ID resolver alongside the already exposed customer resolver.
$taskContractFind = '  deleteTask: (taskId: string) => Promise<void>'
$taskContractReplacement = "  deleteTask: (taskId: string) => Promise<void>`r`n  resolveBackendTaskId: (taskId: string) => string | null"
$tasksProvider = Replace-TextOnce $tasksProvider $taskContractFind $taskContractReplacement 'TaskContextValue task resolver contract'

$replacementBlock1 = @'
  const resolveBackendTaskId = useCallback(
    (taskId: string): string | null => {
      if (!taskId) return null
      const remoteId = idMap[taskId] ?? taskId
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(remoteId)
        ? remoteId
        : null
    },
    [idMap],
  )

$1
'@
$tasksProvider = Replace-RegexOnce $tasksProvider '(?m)(\s*const value = useMemo(?:<TaskContextValue>)?\()' $replacementBlock1 'Tasks provider resolver insertion'

$valueStart = $tasksProvider.IndexOf('  const value = useMemo', [System.StringComparison]::Ordinal)
$valueEnd = $tasksProvider.IndexOf('  return <TaskContext.Provider', $valueStart, [System.StringComparison]::Ordinal)
if ($valueStart -lt 0 -or $valueEnd -lt 0) { throw 'Could not locate TasksProvider context value. No files were written.' }
$valueBlock = $tasksProvider.Substring($valueStart, $valueEnd - $valueStart)
if ($valueBlock -notmatch 'resolveBackendTaskId') {
  $occurrences = ([regex]::Matches($valueBlock, '      deleteTask,')).Count
  if ($occurrences -ne 2) { throw "Expected two deleteTask entries in TaskContext memo; found $occurrences. No files were written." }
  $valueBlock = $valueBlock.Replace('      deleteTask,', "      deleteTask,`r`n      resolveBackendTaskId,")
  $tasksProvider = $tasksProvider.Substring(0, $valueStart) + $valueBlock + $tasksProvider.Substring($valueEnd)
}

# Add the required imports to the Documents module.
$replacementBlock2 = @'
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
'@
$module = Replace-TextOnce $module '} from "./types"' $replacementBlock2 'Documents module imports'

# Add conversion from cloud metadata to the UI model. File bytes stay unloaded until needed.
$replacementBlock3 = @'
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
'@
$module = Replace-TextOnce $module 'function getFileKind(mimeType: string): string {' $replacementBlock3 'cloud document mapper'

# Wire the module to the existing organization, customer and task contexts.
$replacementBlock4 = @'
  const versionInputRef = useRef<HTMLInputElement>(null)
  const organizationContext = useOptionalNexoraOrganization()
  const organizationId = organizationContext?.activeMembership.organization_id ?? null
  const backendEnabled = backendConfigured && Boolean(organizationId)
  const customerContext = useCustomers()
  const taskContext = useTasks()
'@
$module = Replace-TextOnce $module '  const versionInputRef = useRef<HTMLInputElement>(null)' $replacementBlock4 'Documents module context hooks'

$replacementBlock5 = @'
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
'@
$module = Replace-RegexOnce $module '  const customers = useMemo\(\(\) => \{[\s\S]*?\n  \}, \[\]\)\s*\n\s*const tasks = useMemo\(\(\) => \{[\s\S]*?\n  \}, \[\]\)' $replacementBlock5 'Customers and Tasks provider data'

$module = Replace-RegexOnce $module 'function readLocalArray<T>\(key: string\): T\[\] \{[\s\S]*?\n\}' '' 'remove obsolete localStorage customer/task reader'

# Load remote metadata and retain existing local-only records visibly on this device.
$replacementBlock6 = @'
  const refreshDocuments = useCallback(async () => {
    try {
      const localRows = await listDocuments()
      const localDocuments = localRows.map((record) => ({ ...record, source: "local" as const }))
      if (backendEnabled && organizationId) {
        const remoteRows = await listBackendDocuments(organizationId)
        setDocuments([...remoteRows.map(mapCloudDocument), ...localDocuments])
      } else {
        setDocuments(localDocuments)
      }
      setError("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load the document library.")
    } finally {
      setLoading(false)
    }
  }, [backendEnabled, organizationId, mapCloudDocument])
'@
$module = Replace-RegexOnce $module '  const refreshDocuments = useCallback\(async \(\) => \{[\s\S]*?\n  \}, \[\]\)' $replacementBlock6 'Documents cloud refresh'

$replacementBlock7 = @'
  useEffect(() => {
    void refreshDocuments()
  }, [refreshDocuments])
'@
$module = Replace-RegexOnce $module '  useEffect\(\(\) => \{\s*let cancelled = false[\s\S]*?\n  \}, \[\]\)' $replacementBlock7 'Documents initial load effect'

# Translate UI association IDs to their verified Supabase UUIDs before writing metadata.
$replacementBlock8 = @'
  function getBackendMetadata(): BackendDocumentInput {
    const customerId = form.customerId
      ? customerContext.resolveBackendCustomerId(form.customerId)
      : null
    const taskId = form.taskId ? taskContext.resolveBackendTaskId(form.taskId) : null
    if (form.customerId && !customerId) {
      throw new Error("The selected customer is not linked to this workspace yet. Import or refresh the customer first.")
    }
    if (form.taskId && !taskId) {
      throw new Error("The selected task is not linked to this workspace yet. Refresh or import the task first.")
    }
    return {
      name: form.name.trim(),
      description: form.description.trim(),
      folder: form.folder.trim() || "General",
      category: form.category,
      tags: [...new Set(form.tags.split(",").map((tag) => tag.trim()).filter(Boolean))],
      customerId,
      taskId,
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
'@
$module = Replace-TextOnce $module '  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {' $replacementBlock8 'metadata resolver insertion'

$replacementBlock9 = @'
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
      const tags = [...new Set(form.tags.split(",").map((tag) => tag.trim()).filter(Boolean))]
      if (dialog === "edit" && selectedDocument) {
        if (selectedDocument.source === "cloud" && organizationId) {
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
            activity: [...selectedDocument.activity, makeActivity("Updated", "Document details were updated.")],
          }
          await saveDocument(updated)
        }
      } else if (dialog === "upload" && selectedFile) {
        if (backendEnabled && organizationId) {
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

  async function handleArchive
'@
$module = Replace-RegexOnce $module '  async function handleFormSubmit\(event: FormEvent<HTMLFormElement>\) \{[\s\S]*?\n  \}\s*\n\s*async function handleArchive' $replacementBlock9 'cloud-aware document form submit'

$replacementBlock10 = @'
  async function handleArchive(record: DocumentRecord) {
    const archived = Boolean(record.archivedAt)
    try {
      if (record.source === "cloud" && organizationId) {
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
        if (selectedDocument?.id === record.id) setSelectedDocument(updated)
      }
      await refreshDocuments()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update document status.")
    }
  }

  async function handleDelete
'@
$module = Replace-RegexOnce $module '  async function handleArchive\(record: DocumentRecord\) \{[\s\S]*?\n  \}\s*\n\s*async function handleDelete' $replacementBlock10 'cloud-aware archive and restore'

$replacementBlock11 = @'
  async function handleDelete(record: DocumentRecord) {
    const confirmed = window.confirm(`Permanently delete “${record.name}” and its version history?`)
    if (!confirmed) return
    try {
      if (record.source === "cloud" && organizationId) {
        await deleteBackendDocument(organizationId, record.id)
      } else {
        await removeDocument(record.id)
      }
      setDialog(null)
      setSelectedDocument(null)
      await refreshDocuments()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete the document.")
    }
  }

  async function handleNewVersion
'@
$module = Replace-RegexOnce $module '  async function handleDelete\(record: DocumentRecord\) \{[\s\S]*?\n  \}\s*\n\s*async function handleNewVersion' $replacementBlock11 'cloud-aware document delete'

$replacementBlock12 = @'
  async function handleNewVersion(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file || !selectedDocument) return
    setSaving(true)
    setError("")
    try {
      if (selectedDocument.source === "cloud" && organizationId) {
        await uploadBackendDocumentVersion(organizationId, selectedDocument.id, file)
        await refreshDocuments()
        const refreshed = (await listBackendDocuments(organizationId)).find((item) => item.id === selectedDocument.id)
        if (refreshed) setSelectedDocument(mapCloudDocument(refreshed))
      } else {
        if (!selectedDocument.blob) throw new Error("The current local document file is unavailable.")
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
          activity: [...selectedDocument.activity, makeActivity("New version", `Uploaded a new version: ${file.name}.`)],
        }
        await saveDocument(updated)
        await refreshDocuments()
        setSelectedDocument(updated)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to upload a new version.")
    } finally {
      setSaving(false)
      event.target.value = ""
    }
  }

  const linkedLabel
'@
$module = Replace-RegexOnce $module '  async function handleNewVersion\(event: ChangeEvent<HTMLInputElement>\) \{[\s\S]*?\n  \}\s*\n\s*const linkedLabel' $replacementBlock12 'cloud-aware document version upload'

# Replace local-only file access with authenticated cloud downloads when required.
$replacementBlock13 = @'
  async function handleDownload(record: DocumentRecord, version?: DocumentRecord["versions"][number]) {
    try {
      let blob: Blob | null = null
      if (record.source === "cloud" && organizationId) {
        blob = await downloadBackendDocumentFile(organizationId, record.id, version?.id)
      } else {
        blob = version ? version.blob : record.blob
      }
      if (!blob) throw new Error("The document file is unavailable.")
      downloadBlob(blob, version?.fileName ?? record.fileName)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to download the document.")
    }
  }

  async function openPreview(record: DocumentRecord) {
    try {
      const blob = record.source === "cloud" && organizationId
        ? await downloadBackendDocumentFile(organizationId, record.id)
        : record.blob
      if (!blob) throw new Error("The document file is unavailable.")
      const url = URL.createObjectURL(blob)
      setPreviewUrl(url)
      setSelectedDocument(record)
      setDialog("preview")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to preview the document.")
    }
  }

  function openPreviewLegacyMarker(record: DocumentRecord) {
'@
$module = Replace-TextOnce $module '  function openPreview(record: DocumentRecord) {' $replacementBlock13 'async cloud preview and download handlers'

# Remove the obsolete synchronous preview implementation, leaving closePreview intact.
$replacementBlock14 = @'
  function closePreview
'@
$module = Replace-RegexOnce $module '  function openPreviewLegacyMarker\(record: DocumentRecord\) \{[\s\S]*?\n  \}\s*\n\s*function closePreview' $replacementBlock14 'remove old local-only preview handler'

# Update every UI download entry point to use the cloud-aware handler.
$module = Replace-TextOnce $module 'onClick={() => downloadBlob(record.blob, record.fileName)}' 'onClick={() => void handleDownload(record)}' 'table document download'
$module = Replace-TextOnce $module 'onClick={() => downloadBlob(version.blob, version.fileName)}' 'onClick={() => void handleDownload(selectedDocument, version)}' 'historical version download'
$selectedDownloadFind = 'onClick={() => downloadBlob(selectedDocument.blob, selectedDocument.fileName)}'
$selectedDownloadCount = ([regex]::Matches($module, [regex]::Escape($selectedDownloadFind))).Count
if ($selectedDownloadCount -ne 2) { throw "Expected two selected-document download buttons; found $selectedDownloadCount. No files were written." }
$module = $module.Replace($selectedDownloadFind, 'onClick={() => void handleDownload(selectedDocument)}')
$module = Replace-TextOnce $module 'onClick={() => openPreview(record)}' 'onClick={() => void openPreview(record)}' 'async preview callback'

# Verify type references and expected code paths before touching the working tree.
foreach ($needle in @(
  'useOptionalNexoraOrganization',
  'listBackendDocuments(organizationId)',
  'createBackendDocument(organizationId',
  'uploadBackendDocumentVersion(organizationId',
  'downloadBackendDocumentFile(organizationId',
  'deleteBackendDocument(organizationId',
  'resolveBackendTaskId'
)) {
  if (($module + $tasksProvider + $backendShell) -notlike "*$needle*") {
    throw "Post-patch validation failed for '$needle'. No files were written."
  }
}

# Back up originals, then write only the four scoped source files.
Copy-Item -LiteralPath $modulePath -Destination (Join-Path $backupDir 'documents-module.tsx')
Copy-Item -LiteralPath $typesPath -Destination (Join-Path $backupDir 'types.ts')
Copy-Item -LiteralPath $tasksProviderPath -Destination (Join-Path $backupDir 'tasks-provider.tsx')
Copy-Item -LiteralPath $backendShellPath -Destination (Join-Path $backupDir 'backend-shell.tsx')
$utf8 = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText((Resolve-Path $modulePath), $module, $utf8)
[System.IO.File]::WriteAllText((Resolve-Path $typesPath), $types, $utf8)
[System.IO.File]::WriteAllText((Resolve-Path $tasksProviderPath), $tasksProvider, $utf8)
[System.IO.File]::WriteAllText((Resolve-Path $backendShellPath), $backendShell, $utf8)

Write-Host "`n========== DOCUMENTS STAGE 2 PATCH APPLIED ==========" -ForegroundColor Green
Write-Host "Backup: $backupDir"
Write-Host 'Cloud documents now use Supabase metadata and private Storage; local IndexedDB documents remain visible and local.'
Write-Host 'No automatic local-document import and no Supabase database writes were performed by this script.'

npx prettier --write $modulePath $typesPath $tasksProviderPath $backendShellPath

$checks = @(
  @{ Name = 'TypeScript'; Command = 'npm run typecheck' },
  @{ Name = 'Unit tests'; Command = 'npm run test' },
  @{ Name = 'Lint'; Command = 'npm run lint' },
  @{ Name = 'Production build'; Command = 'npm run build' }
)
$results = foreach ($check in $checks) {
  Write-Host "`n========== $($check.Name) ==========" -ForegroundColor Cyan
  if ($check.Command -eq 'npm run typecheck') { npm run typecheck }
  elseif ($check.Command -eq 'npm run test') { npm run test }
  elseif ($check.Command -eq 'npm run lint') { npm run lint }
  else { npm run build }
  [PSCustomObject]@{ Check = $check.Name; ExitCode = $LASTEXITCODE; Result = if ($LASTEXITCODE -eq 0) { 'PASS' } else { 'FAIL' } }
}

Write-Host "`n========== STAGE 2 VALIDATION SUMMARY ==========" -ForegroundColor Green
$results | Format-Table -AutoSize
if (@($results | Where-Object { $_.ExitCode -ne 0 }).Count -gt 0) {
  Write-Warning "One or more checks failed. Review the output and use the backup at $backupDir before making further edits."
  exit 1
}
Write-Host "`nNext: perform the live Documents smoke test only after confirming the SQL verification query returns display_name and folder." -ForegroundColor Yellow
