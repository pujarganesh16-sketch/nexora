$ErrorActionPreference = "Stop"

$projectRoot = (Get-Location).Path
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "package.json"))) {
    throw "Run this script from the Nexora project root (the folder containing package.json)."
}

$schemaPath = Join-Path $projectRoot "src\lib\backend\schemas.ts"
$backendPath = Join-Path $projectRoot "src\lib\backend\tasks.ts"

if (-not (Test-Path -LiteralPath $schemaPath -PathType Leaf)) {
    throw "Required file not found: src\lib\backend\schemas.ts"
}
if (Test-Path -LiteralPath $backendPath) {
    throw "src\lib\backend\tasks.ts already exists. Stop and inspect it; this script will not overwrite it."
}

$schemaOriginal = Get-Content -LiteralPath $schemaPath -Raw
$oldStatus = 'status: z.enum(["todo", "in_progress", "blocked", "done", "cancelled"]).default("todo"),'
$newStatus = 'status: z.enum(["todo", "in_progress", "in_review", "blocked", "done", "cancelled"]).default("todo"),'

$statusMatches = ([regex]::Matches($schemaOriginal, [regex]::Escape($oldStatus))).Count
if ($statusMatches -ne 1) {
    throw "Expected exactly one existing task status schema declaration, found $statusMatches. No files were changed."
}

$customerIdLine = '  customerId: z.string().uuid().nullable().optional(),'
$assigneeLine = '  assigneeName: optionalText(180),'
if (-not $schemaOriginal.Contains($customerIdLine)) {
    throw "Could not locate the task customerId schema line. No files were changed."
}
if ($schemaOriginal.Contains($assigneeLine)) {
    throw "assigneeName schema already exists. Inspect schemas.ts before continuing."
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $projectRoot "_backups\tasks-backend-stage1-$timestamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
Copy-Item -LiteralPath $schemaPath -Destination (Join-Path $backupDir "schemas.ts")

$schemaUpdated = $schemaOriginal.Replace($oldStatus, $newStatus)
$schemaUpdated = $schemaUpdated.Replace($customerIdLine, "$customerIdLine`r`n$assigneeLine")

$backendSource = @'
import { taskInputSchema } from "./schemas"
import type { TaskInput } from "./schemas"
import { getSupabaseClient } from "./client"

export type BackendTaskStatus =
  | "todo"
  | "in_progress"
  | "in_review"
  | "blocked"
  | "done"
  | "cancelled"

export type BackendTaskPriority = "low" | "medium" | "high" | "urgent"
export type BackendTaskActivityType = "Created" | "Edited" | "Status changed"

export type BackendTaskActivity = {
  id: string
  type: BackendTaskActivityType
  detail: string
  createdAt: string
}

export type BackendTaskRecord = {
  id: string
  organizationId: string
  title: string
  description: string
  status: BackendTaskStatus
  priority: BackendTaskPriority
  assigneeName: string
  dueDate: string
  customerId: string | null
  createdAt: string
  updatedAt: string
  activity: BackendTaskActivity[]
}

export type BackendTaskInput = {
  title: string
  description: string
  status: BackendTaskStatus
  priority: BackendTaskPriority
  assigneeName: string
  dueDate: string
  customerId: string | null
}

export type LegacyTaskRecord = {
  id: string
  title: string
  description: string
  status: string
  priority: string
  assignee: string
  dueDate: string
  customerId: string
  createdAt: string
  updatedAt: string
  activity: Array<{
    id: string
    type: string
    detail: string
    createdAt: string
  }>
}

export type LegacyTaskImportResult = {
  tasksImported: number
  activitiesImported: number
  idMap: Record<string, string>
}

type TaskRow = {
  id: string
  organization_id: string
  customer_id: string | null
  title: string
  description: string | null
  status: BackendTaskStatus
  priority: BackendTaskPriority
  assignee_name: string | null
  due_date: string | null
  created_at: string
  updated_at: string
}

type ActivityEventRow = {
  id: string
  organization_id: string
  actor_id: string | null
  entity_type: string
  entity_id: string | null
  action: string
  metadata: unknown
  created_at: string
}

const TASK_COLUMNS =
  "id, organization_id, customer_id, title, description, status, priority, assignee_name, due_date, created_at, updated_at"

const ACTIVITY_COLUMNS =
  "id, organization_id, actor_id, entity_type, entity_id, action, metadata, created_at"

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function createUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }

  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("")
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join("-")
  }

  throw new Error("Secure UUID generation is unavailable. This operation was not performed.")
}

function assertOrganizationId(organizationId: string): void {
  if (!isUuid(organizationId)) {
    throw new Error("A valid active organization ID is required.")
  }
}

function assertTaskId(taskId: string): void {
  if (!isUuid(taskId)) {
    throw new Error("A valid Supabase task ID is required.")
  }
}

async function getActorId(): Promise<string | null> {
  const { data, error } = await getSupabaseClient().auth.getUser()
  if (error) throw error
  return data.user?.id ?? null
}

function normalizeTaskInput(input: BackendTaskInput): TaskInput {
  return taskInputSchema.parse({
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    assigneeName: input.assigneeName,
    dueDate: input.dueDate,
    customerId: input.customerId,
    assignedTo: null,
  })
}

function safeTimestamp(value: string, fallback: string): string {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback
}

function legacyStatusToBackend(status: string): BackendTaskStatus {
  const statuses: Record<string, BackendTaskStatus> = {
    "To Do": "todo",
    "In Progress": "in_progress",
    "In Review": "in_review",
    Blocked: "blocked",
    Completed: "done",
    Cancelled: "cancelled",
    todo: "todo",
    in_progress: "in_progress",
    in_review: "in_review",
    blocked: "blocked",
    done: "done",
    cancelled: "cancelled",
  }
  const result = statuses[status]
  if (!result) throw new Error(`Task status "${status}" cannot be imported safely.`)
  return result
}

function legacyPriorityToBackend(priority: string): BackendTaskPriority {
  const normalized = priority.toLowerCase()
  if (["low", "medium", "high", "urgent"].includes(normalized)) {
    return normalized as BackendTaskPriority
  }
  throw new Error(`Task priority "${priority}" cannot be imported safely.`)
}

function toTaskActivity(event: ActivityEventRow): BackendTaskActivity | null {
  const metadata = isObject(event.metadata) ? event.metadata : {}
  const type = metadata.type
  const detail = metadata.detail
  if (!["Created", "Edited", "Status changed"].includes(String(type))) return null
  if (typeof detail !== "string") return null
  return {
    id: typeof metadata.activityId === "string" ? metadata.activityId : event.id,
    type: type as BackendTaskActivityType,
    detail,
    createdAt:
      typeof metadata.createdAt === "string" ? metadata.createdAt : event.created_at,
  }
}

function toTaskRecord(row: TaskRow, activity: BackendTaskActivity[] = []): BackendTaskRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    title: row.title,
    description: row.description ?? "",
    status: row.status,
    priority: row.priority,
    assigneeName: row.assignee_name ?? "",
    dueDate: row.due_date ?? "",
    customerId: row.customer_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    activity,
  }
}

function activityAction(type: BackendTaskActivityType): string {
  switch (type) {
    case "Created":
      return "task_created"
    case "Edited":
      return "task_edited"
    case "Status changed":
      return "task_status_changed"
  }
}

async function appendTaskActivity(
  organizationId: string,
  taskId: string,
  type: BackendTaskActivityType,
  detail: string,
  actorId: string | null,
  createdAt = new Date().toISOString(),
  activityId = createUuid(),
): Promise<BackendTaskActivity> {
  const { error } = await getSupabaseClient()
    .from("activity_events")
    .insert({
      organization_id: organizationId,
      actor_id: actorId,
      entity_type: "task",
      entity_id: taskId,
      action: activityAction(type),
      metadata: {
        activityId,
        type,
        detail,
        createdAt,
        source: "tasks_module",
      },
      created_at: createdAt,
    })

  if (error) throw error
  return { id: activityId, type, detail, createdAt }
}

/** Lists tasks and their activity history for one organization. */
export async function listTasks(organizationId: string): Promise<BackendTaskRecord[]> {
  assertOrganizationId(organizationId)
  const client = getSupabaseClient()

  const { data: taskData, error: taskError } = await client
    .from("tasks")
    .select(TASK_COLUMNS)
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })

  if (taskError) throw taskError
  const rows = (taskData ?? []) as unknown as TaskRow[]
  if (rows.length === 0) return []

  const taskIds = rows.map((row) => row.id)
  const { data: activityData, error: activityError } = await client
    .from("activity_events")
    .select(ACTIVITY_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("entity_type", "task")
    .in("entity_id", taskIds)
    .order("created_at", { ascending: true })

  if (activityError) throw activityError

  const activityByTask = new Map<string, BackendTaskActivity[]>()
  for (const event of (activityData ?? []) as unknown as ActivityEventRow[]) {
    if (!event.entity_id) continue
    const activity = toTaskActivity(event)
    if (!activity) continue
    const existing = activityByTask.get(event.entity_id) ?? []
    existing.push(activity)
    activityByTask.set(event.entity_id, existing)
  }

  return rows.map((row) => toTaskRecord(row, activityByTask.get(row.id) ?? []))
}

/** Creates a task and records its initial activity. */
export async function createTask(
  organizationId: string,
  input: BackendTaskInput,
): Promise<BackendTaskRecord> {
  assertOrganizationId(organizationId)
  const values = normalizeTaskInput(input)
  const client = getSupabaseClient()
  const actorId = await getActorId()
  const now = new Date().toISOString()

  const { data, error } = await client
    .from("tasks")
    .insert({
      organization_id: organizationId,
      customer_id: values.customerId || null,
      title: values.title,
      description: values.description || null,
      status: values.status,
      priority: values.priority,
      assignee_name: values.assigneeName || null,
      due_date: values.dueDate || null,
      assigned_to: values.assignedTo ?? null,
      created_by: actorId,
      completed_at: values.status === "done" ? now : null,
      created_at: now,
      updated_at: now,
    })
    .select(TASK_COLUMNS)
    .single()

  if (error) throw error
  const row = data as unknown as TaskRow

  try {
    const activity = await appendTaskActivity(
      organizationId,
      row.id,
      "Created",
      "Task created",
      actorId,
      now,
    )
    return toTaskRecord(row, [activity])
  } catch (cause) {
    const rollback = await client
      .from("tasks")
      .delete()
      .eq("organization_id", organizationId)
      .eq("id", row.id)

    if (rollback.error) {
      throw new Error(
        `Task ${row.id} was created, but its activity could not be saved and automatic rollback failed. Refresh the task list before retrying. Original error: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    throw new Error(
      `Task creation was rolled back because its activity could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** Updates a task and appends an activity event. */
export async function updateTask(
  organizationId: string,
  taskId: string,
  input: BackendTaskInput,
  activityType: "Edited" | "Status changed",
  detail: string,
): Promise<BackendTaskRecord> {
  assertOrganizationId(organizationId)
  assertTaskId(taskId)
  const values = normalizeTaskInput(input)
  const now = new Date().toISOString()

  const { data, error } = await getSupabaseClient()
    .from("tasks")
    .update({
      customer_id: values.customerId || null,
      title: values.title,
      description: values.description || null,
      status: values.status,
      priority: values.priority,
      assignee_name: values.assigneeName || null,
      due_date: values.dueDate || null,
      assigned_to: values.assignedTo ?? null,
      completed_at: values.status === "done" ? now : null,
    })
    .eq("organization_id", organizationId)
    .eq("id", taskId)
    .select(TASK_COLUMNS)
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error("Task was not found in the active organization.")

  try {
    const actorId = await getActorId()
    const activity = await appendTaskActivity(
      organizationId,
      taskId,
      activityType,
      detail,
      actorId,
      now,
    )
    return toTaskRecord(data as unknown as TaskRow, [activity])
  } catch (cause) {
    throw new Error(
      `Task details were saved, but its activity history could not be saved. Refresh before retrying. ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** Permanently deletes a task in the active organization. */
export async function deleteTask(organizationId: string, taskId: string): Promise<void> {
  assertOrganizationId(organizationId)
  assertTaskId(taskId)

  const { data, error } = await getSupabaseClient()
    .from("tasks")
    .delete()
    .eq("organization_id", organizationId)
    .eq("id", taskId)
    .select("id")
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error("Task was not found in the active organization.")
}

/**
 * Imports existing browser tasks without overwriting cloud records.
 * IDs and activity IDs are mapped into metadata so retries are safe after partial failure.
 */
export async function importLegacyTasks(
  organizationId: string,
  legacyTasks: LegacyTaskRecord[],
  existingIdMap: Record<string, string>,
  resolveCustomerId: (localCustomerId: string) => string | null,
  onIdMapped?: (legacyId: string, remoteId: string) => void,
): Promise<LegacyTaskImportResult> {
  assertOrganizationId(organizationId)
  if (legacyTasks.length === 0) {
    return { tasksImported: 0, activitiesImported: 0, idMap: { ...existingIdMap } }
  }

  const client = getSupabaseClient()
  const actorId = await getActorId()
  const now = new Date().toISOString()
  const idMap = { ...existingIdMap }

  const { data: taskData, error: taskError } = await client
    .from("tasks")
    .select("id")
    .eq("organization_id", organizationId)
  if (taskError) throw taskError
  const existingTaskIds = new Set((taskData ?? []).map((row) => String(row.id)))

  const { data: eventData, error: eventError } = await client
    .from("activity_events")
    .select("entity_id, metadata")
    .eq("organization_id", organizationId)
    .eq("entity_type", "task")
  if (eventError) throw eventError

  const knownActivities = new Map<string, Set<string>>()
  for (const event of eventData ?? []) {
    const entityId = event.entity_id as string | null
    if (!entityId) continue
    const metadata = isObject(event.metadata) ? event.metadata : {}
    const activityId = metadata.activityId
    if (typeof activityId !== "string") continue
    const known = knownActivities.get(entityId) ?? new Set<string>()
    known.add(activityId)
    knownActivities.set(entityId, known)
  }

  let tasksImported = 0
  let activitiesImported = 0

  for (const legacy of legacyTasks) {
    if (!legacy.id || !legacy.title.trim()) {
      throw new Error("A local task is missing its ID or title. Import stopped.")
    }

    const customerId = legacy.customerId ? resolveCustomerId(legacy.customerId) : null
    if (legacy.customerId && !customerId) {
      throw new Error(
        `The customer linked to task "${legacy.title}" has not been imported into this workspace. Import customers first, then retry Tasks import.`,
      )
    }

    const values = normalizeTaskInput({
      title: legacy.title,
      description: legacy.description,
      status: legacyStatusToBackend(legacy.status),
      priority: legacyPriorityToBackend(legacy.priority),
      assigneeName: legacy.assignee,
      dueDate: legacy.dueDate,
      customerId,
    })

    const legacyIdSuffix = legacy.id.startsWith("task-") ? legacy.id.slice(5) : legacy.id
    let remoteId = idMap[legacy.id] ?? (isUuid(legacyIdSuffix) ? legacyIdSuffix : createUuid())
    if (!isUuid(remoteId)) remoteId = createUuid()

    if (idMap[legacy.id] !== remoteId) {
      idMap[legacy.id] = remoteId
      onIdMapped?.(legacy.id, remoteId)
    }

    if (!existingTaskIds.has(remoteId)) {
      const createdAt = safeTimestamp(legacy.createdAt, now)
      const updatedAt = safeTimestamp(legacy.updatedAt, createdAt)
      const payload = {
        id: remoteId,
        organization_id: organizationId,
        customer_id: values.customerId || null,
        title: values.title,
        description: values.description || null,
        status: values.status,
        priority: values.priority,
        assignee_name: values.assigneeName || null,
        due_date: values.dueDate || null,
        assigned_to: values.assignedTo ?? null,
        created_by: actorId,
        completed_at: values.status === "done" ? updatedAt : null,
        created_at: createdAt,
        updated_at: updatedAt,
      }

      let { error: insertError } = await client.from("tasks").insert(payload)
      if (insertError?.code === "23505") {
        const { data: collision, error: collisionError } = await client
          .from("tasks")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("id", remoteId)
          .maybeSingle()
        if (collisionError) throw collisionError

        if (collision) {
          existingTaskIds.add(remoteId)
          insertError = null
        } else {
          remoteId = createUuid()
          idMap[legacy.id] = remoteId
          onIdMapped?.(legacy.id, remoteId)
          const retry = await client.from("tasks").insert({ ...payload, id: remoteId })
          insertError = retry.error
        }
      }
      if (insertError) throw insertError
      if (!existingTaskIds.has(remoteId)) tasksImported += 1
      existingTaskIds.add(remoteId)
    }

    const knownForTask = knownActivities.get(remoteId) ?? new Set<string>()
    for (const activity of legacy.activity ?? []) {
      if (!activity.id || !activity.detail.trim()) continue
      if (knownForTask.has(activity.id)) continue
      if (!["Created", "Edited", "Status changed"].includes(activity.type)) continue

      const createdAt = safeTimestamp(activity.createdAt, now)
      const type = activity.type as BackendTaskActivityType
      const { error: activityInsertError } = await client.from("activity_events").insert({
        organization_id: organizationId,
        actor_id: actorId,
        entity_type: "task",
        entity_id: remoteId,
        action: "task_activity_imported",
        metadata: {
          activityId: activity.id,
          type,
          detail: activity.detail,
          createdAt,
          source: "legacy_local_storage",
        },
        created_at: createdAt,
      })
      if (activityInsertError) throw activityInsertError

      knownForTask.add(activity.id)
      activitiesImported += 1
    }
    knownActivities.set(remoteId, knownForTask)
  }

  return { tasksImported, activitiesImported, idMap }
}
'@

# Write the new service first. The schema update follows only after all preflight checks pass.
New-Item -ItemType Directory -Path (Split-Path -Parent $backendPath) -Force | Out-Null
Set-Content -LiteralPath $backendPath -Value $backendSource -Encoding UTF8
Set-Content -LiteralPath $schemaPath -Value $schemaUpdated -Encoding UTF8

Write-Host "`n========== TASKS BACKEND STAGE 1 CREATED ==========" -ForegroundColor Green
Write-Host "New backend service: src\lib\backend\tasks.ts"
Write-Host "Updated validation schema: src\lib\backend\schemas.ts"
Write-Host "Backup: $backupDir"
Write-Host "Database records modified: NO"
Write-Host "Supabase schema modified: NO (the verified migration was already applied)"
Write-Host "`nNext: run npm run typecheck and npm run lint, then share the complete output."
