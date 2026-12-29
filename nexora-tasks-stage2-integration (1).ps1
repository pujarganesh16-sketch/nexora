$ErrorActionPreference = "Stop"

Set-Location "C:\Users\pujar\business-operations-platform"

function Read-ProjectFile([string]$RelativePath) {
    $fullPath = Join-Path (Get-Location) $RelativePath
    if (!(Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        throw "Required file is missing: $RelativePath"
    }
    return [System.IO.File]::ReadAllText($fullPath).Replace("`r`n", "`n").Replace("`r", "`n")
}

function Replace-ExactOnce(
    [string]$Content,
    [string]$OldText,
    [string]$NewText,
    [string]$Description
) {
    $first = $Content.IndexOf($OldText, [System.StringComparison]::Ordinal)
    if ($first -lt 0) {
        throw "Could not find the expected source section: $Description. No files have been modified."
    }
    $second = $Content.IndexOf($OldText, $first + $OldText.Length, [System.StringComparison]::Ordinal)
    if ($second -ge 0) {
        throw "The source section is not unique: $Description. No files have been modified."
    }
    return $Content.Substring(0, $first) + $NewText + $Content.Substring($first + $OldText.Length)
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}

Write-Host "Preparing Nexora Tasks Stage 2 integration..." -ForegroundColor Cyan

$providerPath = Join-Path (Get-Location) "src\components\tasks\tasks-provider.tsx"
if (Test-Path -LiteralPath $providerPath) {
    throw "Tasks provider already exists. Stop and inspect src\components\tasks\tasks-provider.tsx; this script will not overwrite it."
}

$backendTasks = Read-ProjectFile "src\lib\backend\tasks.ts"
foreach ($requiredExport in @("export async function listTasks", "export async function createTask", "export async function updateTask", "export async function deleteTask", "export async function importLegacyTasks")) {
    if (!$backendTasks.Contains($requiredExport)) {
        throw "Stage 1 backend service is missing expected export: $requiredExport"
    }
}

# Read and stage every existing-file change in memory first. No project file is
# written until all source anchors have been found exactly once.
$customerProvider = Read-ProjectFile "src\components\customers\customers-provider.tsx"
$backendShell = Read-ProjectFile "src\components\auth\backend-shell.tsx"
$tasksModule = Read-ProjectFile "src\components\tasks\tasks-module.tsx"
$taskTypes = Read-ProjectFile "src\components\tasks\types.ts"
$dashboard = Read-ProjectFile "src\Dashboard.tsx"

if ($customerProvider.Contains("resolveBackendCustomerId")) {
    throw "Customer backend-ID resolver already exists. Stop and inspect the Customers provider."
}
if ($backendShell.Contains("TasksProvider")) {
    throw "Backend shell already references TasksProvider. Stop and inspect the provider composition."
}
if ($tasksModule.Contains("useTasks()")) {
    throw "Tasks module already uses the Tasks provider. Stop and inspect the existing integration."
}
if ($dashboard.Contains("useTasks()")) {
    throw "Dashboard already uses the Tasks provider. Stop and inspect overdue workflow integration."
}

$customerProvider = Replace-ExactOnce $customerProvider @'
  addInteraction: (customerId: string, input: CustomerInteractionInput) => Promise<void>
}
'@ @'
  addInteraction: (customerId: string, input: CustomerInteractionInput) => Promise<void>
  resolveBackendCustomerId: (customerId: string) => string | null
}
'@ "Customers context type"

$customerProvider = Replace-ExactOnce $customerProvider @'
  const value = useMemo<CustomerContextValue>(
'@ @'
  const resolveBackendCustomerId = useCallback(
    (customerId: string): string | null => {
      if (!customerId) return null
      const remoteId = idMap[customerId] ?? customerId
      return isUuid(remoteId) ? remoteId : null
    },
    [idMap],
  )

  const value = useMemo<CustomerContextValue>(
'@ "Customers remote-ID resolver"

$customerProvider = Replace-ExactOnce $customerProvider @'
      canWrite: !loading && !error && !migrationRequired && !importing,
      refresh,
'@ @'
      canWrite: !loading && !error && !migrationRequired && !importing,
      resolveBackendCustomerId,
      refresh,
'@ "Customers context value"

$customerProvider = Replace-ExactOnce $customerProvider @'
      addInteraction,
    ],
'@ @'
      addInteraction,
      resolveBackendCustomerId,
    ],
'@ "Customers context dependencies"

$taskTypes = Replace-ExactOnce $taskTypes @'
export const taskStatuses = ["To Do", "In Progress", "In Review", "Completed"] as const
'@ @'
export const taskStatuses = ["To Do", "In Progress", "In Review", "Blocked", "Completed", "Cancelled"] as const
'@ "Task UI statuses"

$backendShell = Replace-ExactOnce $backendShell @'
import { CustomersProvider } from "../customers/customers-provider"
'@ @'
import { CustomersProvider } from "../customers/customers-provider"
import { TasksProvider } from "../tasks/tasks-provider"
'@ "Tasks provider import"

$backendShell = Replace-ExactOnce $backendShell @'
    return <CustomersProvider organizationId={null}>{children}</CustomersProvider>
'@ @'
    return (
      <CustomersProvider organizationId={null}>
        <TasksProvider organizationId={null}>{children}</TasksProvider>
      </CustomersProvider>
    )
'@ "Local-mode provider composition"

$backendShell = Replace-ExactOnce $backendShell @'
      <CustomersProvider organizationId={activeMembership.organization_id}>
        {children}
      </CustomersProvider>
'@ @'
      <CustomersProvider organizationId={activeMembership.organization_id}>
        <TasksProvider organizationId={activeMembership.organization_id}>
          {children}
        </TasksProvider>
      </CustomersProvider>
'@ "Authenticated provider composition"

$tasksModule = Replace-ExactOnce $tasksModule @'
import { useEffect, useMemo, useState } from "react"
'@ @'
import { useMemo, useState } from "react"
'@ "Tasks module React imports"

$tasksModule = Replace-ExactOnce $tasksModule @'
import { loadTaskCustomers, loadTasks, saveTasks, createId } from "./persistence"
'@ @'
import { useTasks } from "./tasks-provider"
import { useCustomers } from "@/components/customers/customers-provider"
'@ "Tasks module provider imports"

$tasksModule = Replace-ExactOnce $tasksModule @'
function isOverdue(task: Task) {
  return (
    task.status !== "Completed" &&
    !!task.dueDate &&
    new Date(`${task.dueDate}T23:59:59`).getTime() < Date.now()
  )
}
'@ @'
function isOverdue(task: Task) {
  return (
    task.status !== "Completed" &&
    task.status !== "Cancelled" &&
    !!task.dueDate &&
    new Date(`${task.dueDate}T23:59:59`).getTime() < Date.now()
  )
}
'@ "Overdue status handling"

$tasksModule = Replace-ExactOnce $tasksModule @'
export function TasksModule() {
  const [tasks, setTasks] = useState<Task[]>(loadTasks)
  const [customers] = useState(loadTaskCustomers)
  const [search, setSearch] = useState("")
'@ @'
export function TasksModule() {
  const {
    tasks,
    loading,
    error,
    cacheWarning,
    backendEnabled,
    migrationRequired,
    importing,
    canWrite,
    refresh,
    importLocalTasks,
    createTask,
    updateTask,
    deleteTask,
  } = useTasks()
  const { customers } = useCustomers()
  const [search, setSearch] = useState("")
'@ "Tasks module provider state"

$tasksModule = Replace-ExactOnce $tasksModule @'
  const [form, setForm] = useState<FormState>(emptyForm)

  useEffect(() => {
    if (!saveTasks(tasks)) toast.error("Could not save task data in this browser.")
  }, [tasks])
'@ @'
  const [form, setForm] = useState<FormState>(emptyForm)
  const [saving, setSaving] = useState(false)
'@ "Tasks module local persistence removal"

$tasksModule = Replace-ExactOnce $tasksModule @'
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form.title.trim()) {
      toast.error("Task title is required.")
      return
    }
    const now = new Date().toISOString()
    if (editing) {
      const statusChanged = editing.status !== form.status
      setTasks((current) =>
        current.map((task) => {
          if (task.id !== editing.id) return task
          const taskStatusChanged = task.status !== form.status
          return {
            ...task,
            ...form,
            title: form.title.trim(),
            assignee: form.assignee.trim(),
            updatedAt: now,
            activity: [
              ...task.activity,
              {
                id: createId("activity"),
                type: taskStatusChanged ? "Status changed" : "Edited",
                detail: taskStatusChanged
                  ? `Status changed to ${form.status}`
                  : "Task details updated",
                createdAt: now,
              },
            ],
          }
        }),
      )
      if (statusChanged) {
        dispatchWorkflowEvent({
          key: `${editing.id}:${form.status}:${now}`,
          trigger: "Task status changed",
          data: {
            taskId: editing.id,
            taskPriority: form.priority,
            taskStatus: form.status,
            taskAssignee: form.assignee,
            customerAssociation: form.customerId ? "Associated" : "Unassociated",
          },
        })
      }
      toast.success("Task updated.")
    } else {
      const taskId = createId("task")
      setTasks((current) => [
        ...current,
        {
          id: taskId,
          ...form,
          title: form.title.trim(),
          assignee: form.assignee.trim(),
          createdAt: now,
          updatedAt: now,
          activity: [
            {
              id: createId("activity"),
              type: "Created",
              detail: "Task created",
              createdAt: now,
            },
          ],
        },
      ])
      dispatchWorkflowEvent({
        key: taskId,
        trigger: "Task created",
        data: {
          taskId,
          taskPriority: form.priority,
          taskStatus: form.status,
          taskAssignee: form.assignee,
          customerAssociation: form.customerId ? "Associated" : "Unassociated",
        },
      })
      toast.success("Task created.")
    }
    setFormOpen(false)
  }

  function changeStatus(task: Task, status: TaskStatus) {
    const now = new Date().toISOString()
    setTasks((current) =>
      current.map((item) =>
        item.id === task.id
          ? {
              ...item,
              status,
              updatedAt: now,
              activity: [
                ...item.activity,
                {
                  id: createId("activity"),
                  type: "Status changed",
                  detail: `Status changed to ${status}`,
                  createdAt: now,
                },
              ],
            }
          : item,
      ),
    )
    dispatchWorkflowEvent({
      key: `${task.id}:${status}:${now}`,
      trigger: "Task status changed",
      data: {
        taskId: task.id,
        taskPriority: task.priority,
        taskStatus: status,
        taskAssignee: task.assignee,
        customerAssociation: task.customerId ? "Associated" : "Unassociated",
      },
    })
  }
'@ @'
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form.title.trim()) {
      toast.error("Task title is required.")
      return
    }

    setSaving(true)
    try {
      if (editing) {
        const statusChanged = editing.status !== form.status
        await updateTask(editing.id, form)
        if (statusChanged) {
          dispatchWorkflowEvent({
            key: `${editing.id}:${form.status}:${new Date().toISOString()}`,
            trigger: "Task status changed",
            data: {
              taskId: editing.id,
              taskPriority: form.priority,
              taskStatus: form.status,
              taskAssignee: form.assignee,
              customerAssociation: form.customerId ? "Associated" : "Unassociated",
            },
          })
        }
        toast.success("Task updated.")
      } else {
        const created = await createTask(form)
        dispatchWorkflowEvent({
          key: created.id,
          trigger: "Task created",
          data: {
            taskId: created.id,
            taskPriority: form.priority,
            taskStatus: form.status,
            taskAssignee: form.assignee,
            customerAssociation: form.customerId ? "Associated" : "Unassociated",
          },
        })
        toast.success("Task created.")
      }
      setFormOpen(false)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Unable to save the task.")
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(task: Task, status: TaskStatus) {
    if (task.status === status) return
    setSaving(true)
    try {
      await updateTask(task.id, { ...task, status })
      dispatchWorkflowEvent({
        key: `${task.id}:${status}:${new Date().toISOString()}`,
        trigger: "Task status changed",
        data: {
          taskId: task.id,
          taskPriority: task.priority,
          taskStatus: status,
          taskAssignee: task.assignee,
          customerAssociation: task.customerId ? "Associated" : "Unassociated",
        },
      })
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Unable to update task status.")
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    setSaving(true)
    try {
      await deleteTask(deleting.id)
      setDeleting(null)
      toast.success("Task deleted.")
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Unable to delete the task.")
    } finally {
      setSaving(false)
    }
  }

  async function handleImport() {
    try {
      const result = await importLocalTasks()
      toast.success(
        `Imported ${result.tasksImported} task(s) and ${result.activitiesImported} activity record(s).`,
      )
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Unable to import local tasks.")
    }
  }
'@ "Tasks module CRUD handlers"

$tasksModule = Replace-ExactOnce $tasksModule @'
        <Button onClick={openCreate}>
'@ @'
        <Button onClick={openCreate} disabled={!canWrite}>
'@ "Disable task creation when persistence is not ready"

$tasksModule = Replace-ExactOnce $tasksModule @'
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
'@ @'
      {backendEnabled && (error || migrationRequired || cacheWarning) && (
        <div className="mb-5 space-y-2 rounded-xl border border-border bg-card p-4">
          {error && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-destructive">Tasks connection: {error}</p>
              <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={loading}>
                {loading ? "Refreshing..." : "Refresh tasks"}
              </Button>
            </div>
          )}
          {migrationRequired && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">Local tasks need to be imported</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Your browser task records are preserved. Import them into this workspace before editing cloud tasks.
                </p>
              </div>
              <Button size="sm" onClick={() => void handleImport()} disabled={loading || importing || Boolean(error)}>
                {importing ? "Importing..." : "Import local tasks"}
              </Button>
            </div>
          )}
          {cacheWarning && <p className="text-xs text-muted-foreground">{cacheWarning}</p>}
        </div>
      )}

      {backendEnabled && loading && (
        <p className="mb-4 text-xs text-muted-foreground" role="status">Synchronising tasks with your workspace...</p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
'@ "Tasks sync and migration controls"

$tasksModule = Replace-ExactOnce $tasksModule @'
                        onChange={(event) => changeStatus(task, event.target.value as TaskStatus)}
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs"
'@ @'
                        onChange={(event) => void changeStatus(task, event.target.value as TaskStatus)}
                        disabled={!canWrite || saving}
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs"
'@ "Persist status changes"

$tasksModule = Replace-ExactOnce $tasksModule @'
                          onClick={() => openEdit(task)}
'@ @'
                          onClick={() => openEdit(task)}
                          disabled={!canWrite || saving}
'@ "Disable editing while read-only"

$tasksModule = Replace-ExactOnce $tasksModule @'
                          onClick={() => setDeleting(task)}
'@ @'
                          onClick={() => setDeleting(task)}
                          disabled={!canWrite || saving}
'@ "Disable deletion while read-only"

$tasksModule = Replace-ExactOnce $tasksModule @'
              <Button type="submit">{editing ? "Save changes" : "Create task"}</Button>
'@ @'
              <Button type="submit" disabled={saving || !canWrite}>
                {saving ? "Saving..." : editing ? "Save changes" : "Create task"}
              </Button>
'@ "Task form save state"

$tasksModule = Replace-ExactOnce $tasksModule @'
              onClick={() => {
                if (deleting)
                  setTasks((current) => current.filter((task) => task.id !== deleting.id))
                setDeleting(null)
                toast.success("Task deleted.")
              }}
'@ @'
              onClick={() => void confirmDelete()}
              disabled={saving}
'@ "Persist task deletion"

$dashboard = Replace-ExactOnce $dashboard @'
import { useEffect, useMemo, useState } from "react"
'@ @'
import { useEffect, useMemo, useRef, useState } from "react"
'@ "Dashboard React imports"

$dashboard = Replace-ExactOnce $dashboard @'
import { TasksModule } from "@/components/tasks/tasks-module"
'@ @'
import { TasksModule } from "@/components/tasks/tasks-module"
import { useTasks } from "@/components/tasks/tasks-provider"
'@ "Dashboard Tasks provider imports"

$dashboard = Replace-ExactOnce $dashboard @'
function dispatchOverdueTask(task: unknown): void {
  if (!task || typeof task !== "object") return

  const item = task as Record<string, unknown>

  if (
    typeof item.id !== "string" ||
    typeof item.dueDate !== "string" ||
    !item.dueDate ||
    item.status === "Completed"
  )
    return

  const overdueAt = new Date(`${item.dueDate}T23:59:59`).getTime()
  if (!(overdueAt < Date.now())) return

  dispatchWorkflowEvent({
    key: `overdue:${item.id}`,
    trigger: "Task overdue",
    data: {
      taskId: item.id,
      taskPriority: item.priority,
      taskStatus: item.status,
      taskAssignee: item.assignee,
      customerAssociation: item.customerId ? "Associated" : "Unassociated",
    },
  })
}

function evaluateOverdueTasks(): void {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem("nexora.tasks.v1") ?? "[]")
    if (Array.isArray(parsed)) parsed.forEach(dispatchOverdueTask)
  } catch {
    // Invalid task data is ignored for workflow overdue evaluation.
  }
}

'@ @'
'@ "Remove Dashboard localStorage overdue reader"

$dashboard = Replace-ExactOnce $dashboard @'
function App() {
  const location = useLocation()
'@ @'
function App() {
  const { tasks, loading: tasksLoading } = useTasks()
  const processedOverdueTasks = useRef(new Set<string>())
  const location = useLocation()
'@ "Dashboard task context"

$dashboard = Replace-ExactOnce $dashboard @'
  useEffect(() => {
    evaluateOverdueTasks()
  }, [])

'@ @'
  useEffect(() => {
    if (tasksLoading) return

    for (const task of tasks) {
      if (!task.dueDate || task.status === "Completed" || task.status === "Cancelled") continue
      const overdueAt = new Date(`${task.dueDate}T23:59:59`).getTime()
      if (!(overdueAt < Date.now())) continue

      const eventKey = `overdue:${task.id}`
      if (processedOverdueTasks.current.has(eventKey)) continue
      processedOverdueTasks.current.add(eventKey)

      dispatchWorkflowEvent({
        key: eventKey,
        trigger: "Task overdue",
        data: {
          taskId: task.id,
          taskPriority: task.priority,
          taskStatus: task.status,
          taskAssignee: task.assignee,
          customerAssociation: task.customerId ? "Associated" : "Unassociated",
        },
      })
    }
  }, [tasks, tasksLoading])

'@ "Drive overdue workflow events from provider tasks"

# Complete provider source. The provider keeps local-only mode working and
# requires an explicit, resumable import before local records become cloud data.
$tasksProviderSource = @'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"

import { useCustomers } from "@/components/customers/customers-provider"
import { backendConfigured } from "@/lib/backend/client"
import {
  createTask as createBackendTask,
  deleteTask as deleteBackendTask,
  importLegacyTasks,
  listTasks as listBackendTasks,
  updateTask as updateBackendTask,
  type BackendTaskActivity,
  type BackendTaskInput,
  type BackendTaskPriority,
  type BackendTaskRecord,
  type BackendTaskStatus,
  type LegacyTaskRecord,
} from "@/lib/backend/tasks"
import { createId, isTask, saveTasks, TASK_STORAGE_KEY } from "./persistence"
import type { Task, TaskActivity, TaskPriority, TaskStatus } from "./types"

export type TaskDraft = {
  title: string
  description: string
  priority: TaskPriority
  status: TaskStatus
  assignee: string
  dueDate: string
  customerId: string
}

type TaskImportSummary = {
  tasksImported: number
  activitiesImported: number
}

type TaskContextValue = {
  tasks: Task[]
  loading: boolean
  error: string | null
  cacheWarning: string | null
  backendEnabled: boolean
  migrationRequired: boolean
  importing: boolean
  canWrite: boolean
  refresh: () => Promise<void>
  importLocalTasks: () => Promise<TaskImportSummary>
  createTask: (input: TaskDraft) => Promise<Task>
  updateTask: (taskId: string, input: TaskDraft) => Promise<Task>
  deleteTask: (taskId: string) => Promise<void>
}

type LocalTaskSnapshot = {
  raw: string | null
  tasks: Task[]
  valid: boolean
}

const TaskContext = createContext<TaskContextValue | null>(null)

const statusToBackend: Record<TaskStatus, BackendTaskStatus> = {
  "To Do": "todo",
  "In Progress": "in_progress",
  "In Review": "in_review",
  Blocked: "blocked",
  Completed: "done",
  Cancelled: "cancelled",
}

const statusFromBackend: Record<BackendTaskStatus, TaskStatus> = {
  todo: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  blocked: "Blocked",
  done: "Completed",
  cancelled: "Cancelled",
}

const priorityToBackend: Record<TaskPriority, BackendTaskPriority> = {
  Low: "low",
  Medium: "medium",
  High: "high",
  Urgent: "urgent",
}

const priorityFromBackend: Record<BackendTaskPriority, TaskPriority> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function readLocalTaskSnapshot(): LocalTaskSnapshot {
  if (typeof window === "undefined") return { raw: null, tasks: [], valid: true }

  try {
    const raw = window.localStorage.getItem(TASK_STORAGE_KEY)
    if (raw === null) return { raw: null, tasks: [], valid: true }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { raw, tasks: [], valid: false }
    const tasks = parsed.filter(isTask)
    return { raw, tasks, valid: tasks.length === parsed.length }
  } catch {
    return { raw: null, tasks: [], valid: false }
  }
}

function taskIdMapKey(organizationId: string): string {
  return `nexora.tasks.id-map.v1.${organizationId}`
}

function taskMigrationKey(organizationId: string): string {
  return `nexora.tasks.migration.v1.${organizationId}`
}

function taskBackupKey(organizationId: string): string {
  return `nexora.tasks.backup.v1.${organizationId}`
}

function readTaskIdMap(organizationId: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(taskIdMapKey(organizationId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [legacyId, remoteId] of Object.entries(parsed)) {
      if (typeof remoteId === "string" && isUuid(remoteId)) result[legacyId] = remoteId
    }
    return result
  } catch {
    throw new Error("The saved task ID mapping could not be read. No task data was changed.")
  }
}

function writeTaskIdMap(organizationId: string, value: Record<string, string>): void {
  window.localStorage.setItem(taskIdMapKey(organizationId), JSON.stringify(value))
}

function preserveTaskBackup(organizationId: string, raw: string | null): void {
  if (raw === null) return
  const key = taskBackupKey(organizationId)
  if (window.localStorage.getItem(key) !== null) return
  window.localStorage.setItem(key, JSON.stringify({ createdAt: new Date().toISOString(), raw }))
}

function candidateRemoteTaskId(legacyId: string): string | null {
  const suffix = legacyId.startsWith("task-") ? legacyId.slice(5) : legacyId
  return isUuid(suffix) ? suffix : null
}

function persistTaskCache(tasks: Task[]): boolean {
  return saveTasks(tasks)
}

function toBackendInput(
  input: TaskDraft,
  resolveBackendCustomerId: (customerId: string) => string | null,
): BackendTaskInput {
  const customerId = input.customerId ? resolveBackendCustomerId(input.customerId) : null
  if (input.customerId && !customerId) {
    throw new Error("Import the linked customer into this workspace before saving this task.")
  }

  return {
    title: input.title.trim(),
    description: input.description.trim(),
    status: statusToBackend[input.status],
    priority: priorityToBackend[input.priority],
    assigneeName: input.assignee.trim(),
    dueDate: input.dueDate,
    customerId,
  }
}

function toLocalTask(
  record: BackendTaskRecord,
  localId: string,
  customers: ReturnType<typeof useCustomers>["customers"],
  resolveBackendCustomerId: (customerId: string) => string | null,
  fallbackCustomerId = "",
): Task {
  const linkedCustomer = record.customerId
    ? customers.find((customer) => resolveBackendCustomerId(customer.id) === record.customerId)
    : undefined

  return {
    id: localId,
    title: record.title,
    description: record.description,
    priority: priorityFromBackend[record.priority],
    status: statusFromBackend[record.status],
    assignee: record.assigneeName,
    dueDate: record.dueDate,
    customerId: linkedCustomer?.id ?? (record.customerId ? fallbackCustomerId || record.customerId : ""),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    activity: record.activity.map((item) => ({ ...item })),
  }
}

function mergeActivity(
  existing: TaskActivity[],
  incoming: BackendTaskActivity[],
): TaskActivity[] {
  const records = new Map<string, TaskActivity>()
  for (const item of existing) records.set(item.id, item)
  for (const item of incoming) records.set(item.id, item)
  return [...records.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

function mapRemoteTasks(
  records: BackendTaskRecord[],
  idMap: Record<string, string>,
  customers: ReturnType<typeof useCustomers>["customers"],
  resolveBackendCustomerId: (customerId: string) => string | null,
): Task[] {
  const reverseMap = new Map<string, string>()
  for (const [legacyId, remoteId] of Object.entries(idMap)) reverseMap.set(remoteId, legacyId)
  return records.map((record) =>
    toLocalTask(
      record,
      reverseMap.get(record.id) ?? record.id,
      customers,
      resolveBackendCustomerId,
    ),
  )
}

function mergeTasks(remote: Task[], local: Task[]): Task[] {
  const merged = new Map<string, Task>()
  for (const task of local) merged.set(task.id, task)
  for (const task of remote) merged.set(task.id, task)
  return [...merged.values()]
}

function toLegacyTask(task: Task): LegacyTaskRecord {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assignee: task.assignee,
    dueDate: task.dueDate,
    customerId: task.customerId,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    activity: task.activity.map((item) => ({ ...item })),
  }
}

export function TasksProvider({
  organizationId,
  children,
}: {
  organizationId: string | null
  children: ReactNode
}) {
  const customerContext = useCustomers()
  const customers = customerContext.customers
  const resolveBackendCustomerId = customerContext.resolveBackendCustomerId
  const customersLoading = customerContext.loading
  const customersError = customerContext.error
  const customersMigrationRequired = customerContext.migrationRequired
  const backendEnabled = backendConfigured && Boolean(organizationId)

  const [tasks, setTasks] = useState<Task[]>(() => readLocalTaskSnapshot().tasks)
  const [loading, setLoading] = useState(backendEnabled)
  const [error, setError] = useState<string | null>(null)
  const [cacheWarning, setCacheWarning] = useState<string | null>(null)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [importing, setImporting] = useState(false)
  const [idMap, setIdMap] = useState<Record<string, string>>({})

  const refresh = useCallback(async () => {
    if (!backendEnabled || !organizationId) {
      const snapshot = readLocalTaskSnapshot()
      if (!snapshot.valid) {
        setError("Local task data is invalid or unreadable. It has not been overwritten.")
        setLoading(false)
        return
      }
      setTasks(snapshot.tasks)
      setMigrationRequired(false)
      setError(null)
      setCacheWarning(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const snapshot = readLocalTaskSnapshot()
      if (!snapshot.valid) {
        throw new Error("Local task data is invalid or unreadable. It has not been overwritten.")
      }

      const savedIdMap = readTaskIdMap(organizationId)
      const remoteRecords = await listBackendTasks(organizationId)
      const remoteTasks = mapRemoteTasks(
        remoteRecords,
        savedIdMap,
        customers,
        resolveBackendCustomerId,
      )
      const remoteIds = new Set(remoteRecords.map((record) => record.id))
      const migrationMarked = window.localStorage.getItem(taskMigrationKey(organizationId)) !== null
      const hasUnmappedLocalTasks = snapshot.tasks.some((task) => {
        const remoteId = savedIdMap[task.id] ?? candidateRemoteTaskId(task.id)
        return !remoteId || !remoteIds.has(remoteId)
      })
      const needsImport =
        snapshot.tasks.length > 0 && (!migrationMarked || hasUnmappedLocalTasks)

      setIdMap(savedIdMap)
      setMigrationRequired(needsImport)
      setTasks(needsImport ? mergeTasks(remoteTasks, snapshot.tasks) : remoteTasks)

      if (!needsImport) {
        try {
          if (!migrationMarked) {
            window.localStorage.setItem(taskMigrationKey(organizationId), new Date().toISOString())
          }
          if (!persistTaskCache(remoteTasks)) {
            setCacheWarning("Cloud tasks loaded, but the local compatibility cache could not be refreshed.")
          } else {
            setCacheWarning(null)
          }
        } catch {
          setCacheWarning("Cloud tasks loaded, but the local compatibility cache could not be refreshed.")
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load tasks from this workspace.")
      const snapshot = readLocalTaskSnapshot()
      if (snapshot.valid) {
        setTasks(snapshot.tasks)
        setMigrationRequired(snapshot.tasks.length > 0)
      }
    } finally {
      setLoading(false)
    }
  }, [backendEnabled, organizationId, customers, resolveBackendCustomerId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const assertWritable = useCallback(() => {
    if (loading) throw new Error("Tasks are still loading. Please try again.")
    if (error) throw new Error("The Tasks connection is not ready. Refresh the task list first.")
    if (migrationRequired) {
      throw new Error("Import your existing browser tasks before editing cloud task records.")
    }
    if (backendEnabled && customersLoading) {
      throw new Error("Customers are still loading. Please try again shortly.")
    }
    if (backendEnabled && customersError) {
      throw new Error("The customer connection is not ready. Refresh Customers before saving linked tasks.")
    }
    if (backendEnabled && customersMigrationRequired) {
      throw new Error("Import your existing browser customers before importing or editing linked tasks.")
    }
  }, [loading, error, migrationRequired, backendEnabled, customersLoading, customersError, customersMigrationRequired])

  const updateLocalState = useCallback(
    (next: Task[]) => {
      if (backendEnabled) {
        setTasks(next)
        if (!persistTaskCache(next)) {
          setCacheWarning("The task change was saved in the cloud, but the local compatibility cache could not be updated.")
        } else {
          setCacheWarning(null)
        }
        return
      }

      if (!persistTaskCache(next)) {
        throw new Error("Could not save task data in this browser. The task list was not changed.")
      }
      setTasks(next)
    },
    [backendEnabled],
  )

  const createTask = useCallback(
    async (input: TaskDraft): Promise<Task> => {
      assertWritable()
      if (backendEnabled && organizationId) {
        const record = await createBackendTask(
          organizationId,
          toBackendInput(input, resolveBackendCustomerId),
        )
        const created = toLocalTask(
          record,
          record.id,
          customers,
          resolveBackendCustomerId,
          input.customerId,
        )
        updateLocalState([...tasks, created])
        return created
      }

      const now = new Date().toISOString()
      const created: Task = {
        id: createId("task"),
        ...input,
        title: input.title.trim(),
        assignee: input.assignee.trim(),
        createdAt: now,
        updatedAt: now,
        activity: [
          {
            id: createId("activity"),
            type: "Created",
            detail: "Task created",
            createdAt: now,
          },
        ],
      }
      updateLocalState([...tasks, created])
      return created
    },
    [assertWritable, backendEnabled, organizationId, resolveBackendCustomerId, customers, tasks, updateLocalState],
  )

  const updateTask = useCallback(
    async (taskId: string, input: TaskDraft): Promise<Task> => {
      assertWritable()
      const existing = tasks.find((task) => task.id === taskId)
      if (!existing) throw new Error("Task was not found in the current workspace.")
      const now = new Date().toISOString()
      const statusChanged = existing.status !== input.status
      const activityType = statusChanged ? "Status changed" : "Edited"
      const detail = statusChanged ? `Status changed to ${input.status}` : "Task details updated"

      if (backendEnabled && organizationId) {
        const remoteId = idMap[taskId] ?? taskId
        if (!isUuid(remoteId)) {
          throw new Error("Import this task before updating it in the Nexora workspace.")
        }
        try {
          const record = await updateBackendTask(
            organizationId,
            remoteId,
            toBackendInput(input, resolveBackendCustomerId),
            activityType,
            detail,
          )
          const mapped = toLocalTask(
            record,
            taskId,
            customers,
            resolveBackendCustomerId,
            existing.customerId,
          )
          const updated: Task = {
            ...mapped,
            activity: mergeActivity(existing.activity, mapped.activity),
          }
          updateLocalState(tasks.map((task) => (task.id === taskId ? updated : task)))
          return updated
        } catch (cause) {
          // The backend service may have saved the row before an activity-event
          // insert failed. Refresh so the UI reflects the actual cloud state.
          try {
            await refresh()
          } catch {
            // Preserve the original operation error for the caller.
          }
          throw cause
        }
      }

      const activity: TaskActivity = {
        id: createId("activity"),
        type: activityType,
        detail,
        createdAt: now,
      }
      const updated: Task = {
        ...existing,
        ...input,
        title: input.title.trim(),
        assignee: input.assignee.trim(),
        updatedAt: now,
        activity: [...existing.activity, activity],
      }
      updateLocalState(tasks.map((task) => (task.id === taskId ? updated : task)))
      return updated
    },
    [assertWritable, tasks, backendEnabled, organizationId, idMap, resolveBackendCustomerId, customers, updateLocalState, refresh],
  )

  const deleteTask = useCallback(
    async (taskId: string): Promise<void> => {
      assertWritable()
      if (!tasks.some((task) => task.id === taskId)) {
        throw new Error("Task was not found in the current workspace.")
      }
      if (backendEnabled && organizationId) {
        const remoteId = idMap[taskId] ?? taskId
        if (!isUuid(remoteId)) {
          throw new Error("Import this task before deleting it from the Nexora workspace.")
        }
        await deleteBackendTask(organizationId, remoteId)
      }
      updateLocalState(tasks.filter((task) => task.id !== taskId))
    },
    [assertWritable, tasks, backendEnabled, organizationId, idMap, updateLocalState],
  )

  const importLocalTasks = useCallback(async (): Promise<TaskImportSummary> => {
    if (!backendEnabled || !organizationId) {
      throw new Error("A connected Nexora workspace is required to import tasks.")
    }
    if (loading || importing) {
      throw new Error("Tasks are still loading or importing. Try again when the current operation finishes.")
    }
    if (customersLoading) {
      throw new Error("Customers are still loading. Import tasks after the customer workspace has loaded.")
    }
    if (customersError) {
      throw new Error("The customer connection is not ready. Refresh Customers before importing linked tasks.")
    }
    if (customersMigrationRequired) {
      throw new Error("Import your existing browser customers first, then retry the Tasks import.")
    }

    setImporting(true)
    setError(null)
    try {
      const snapshot = readLocalTaskSnapshot()
      if (!snapshot.valid) {
        throw new Error("Local task data is invalid or unreadable. Import stopped without changing it.")
      }

      for (const task of snapshot.tasks) {
        if (task.customerId && !resolveBackendCustomerId(task.customerId)) {
          throw new Error(
            `The customer linked to task "${task.title}" has not been imported into this workspace. Import Customers first, then retry Tasks import.`,
          )
        }
      }

      preserveTaskBackup(organizationId, snapshot.raw)

      if (snapshot.tasks.length === 0) {
        window.localStorage.setItem(taskMigrationKey(organizationId), new Date().toISOString())
        setMigrationRequired(false)
        await refresh()
        return { tasksImported: 0, activitiesImported: 0 }
      }

      let currentIdMap = readTaskIdMap(organizationId)
      const result = await importLegacyTasks(
        organizationId,
        snapshot.tasks.map(toLegacyTask),
        currentIdMap,
        resolveBackendCustomerId,
        (legacyId, remoteId) => {
          currentIdMap = { ...currentIdMap, [legacyId]: remoteId }
          writeTaskIdMap(organizationId, currentIdMap)
          setIdMap(currentIdMap)
        },
      )
      currentIdMap = result.idMap
      setIdMap(currentIdMap)
      writeTaskIdMap(organizationId, currentIdMap)

      const remoteRecords = await listBackendTasks(organizationId)
      const remoteTasks = mapRemoteTasks(
        remoteRecords,
        currentIdMap,
        customers,
        resolveBackendCustomerId,
      )
      if (!persistTaskCache(remoteTasks)) {
        throw new Error("Tasks were imported into the cloud, but the local compatibility cache could not be updated. Refresh before retrying.")
      }
      window.localStorage.setItem(taskMigrationKey(organizationId), new Date().toISOString())

      setTasks(remoteTasks)
      setMigrationRequired(false)
      setCacheWarning(null)
      return {
        tasksImported: result.tasksImported,
        activitiesImported: result.activitiesImported,
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Task import failed. Existing browser data was preserved."
      setError(message)
      throw cause instanceof Error ? cause : new Error(message)
    } finally {
      setImporting(false)
      setLoading(false)
    }
  }, [backendEnabled, organizationId, loading, importing, customersLoading, customersError, customersMigrationRequired, resolveBackendCustomerId, refresh, customers])

  const value = useMemo<TaskContextValue>(
    () => ({
      tasks,
      loading,
      error,
      cacheWarning,
      backendEnabled,
      migrationRequired,
      importing,
      canWrite:
        !loading &&
        !error &&
        !migrationRequired &&
        !importing &&
        (!backendEnabled || (!customersLoading && !customersError && !customersMigrationRequired)),
      refresh,
      importLocalTasks,
      createTask,
      updateTask,
      deleteTask,
    }),
    [
      tasks,
      loading,
      error,
      cacheWarning,
      backendEnabled,
      migrationRequired,
      importing,
      customersLoading,
      customersError,
      customersMigrationRequired,
      refresh,
      importLocalTasks,
      createTask,
      updateTask,
      deleteTask,
    ],
  )

  return <TaskContext.Provider value={value}>{children}</TaskContext.Provider>
}

// oxlint-disable-next-line react/only-export-components
export function useTasks(): TaskContextValue {
  const context = useContext(TaskContext)
  if (!context) throw new Error("useTasks must be used inside TasksProvider.")
  return context
}
'@

# Back up only the five files that this integration will modify.
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path (Get-Location) "_backups\tasks-stage2-integration-$timestamp"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$modifiedFiles = @(
    "src\components\customers\customers-provider.tsx",
    "src\components\auth\backend-shell.tsx",
    "src\components\tasks\tasks-module.tsx",
    "src\components\tasks\types.ts",
    "src\Dashboard.tsx"
)
foreach ($relativePath in $modifiedFiles) {
    $source = Join-Path (Get-Location) $relativePath
    $destination = Join-Path $backupDir $relativePath
    $destinationDirectory = Split-Path -Parent $destination
    New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination
}

try {
    Write-Utf8NoBom (Join-Path (Get-Location) "src\components\customers\customers-provider.tsx") $customerProvider
    Write-Utf8NoBom (Join-Path (Get-Location) "src\components\auth\backend-shell.tsx") $backendShell
    Write-Utf8NoBom (Join-Path (Get-Location) "src\components\tasks\tasks-module.tsx") $tasksModule
    Write-Utf8NoBom (Join-Path (Get-Location) "src\components\tasks\types.ts") $taskTypes
    Write-Utf8NoBom (Join-Path (Get-Location) "src\Dashboard.tsx") $dashboard
    Write-Utf8NoBom $providerPath $tasksProviderSource
} catch {
    Write-Host "An error occurred while writing Stage 2 files. Restoring the original files..." -ForegroundColor Red
    foreach ($relativePath in $modifiedFiles) {
        $source = Join-Path (Get-Location) $relativePath
        $saved = Join-Path $backupDir $relativePath
        if (Test-Path -LiteralPath $saved -PathType Leaf) {
            Copy-Item -LiteralPath $saved -Destination $source -Force
        }
    }
    if (Test-Path -LiteralPath $providerPath -PathType Leaf) {
        Remove-Item -LiteralPath $providerPath -Force
    }
    Write-Host "Original files restored from: $backupDir" -ForegroundColor Yellow
    throw
}

Write-Host "" 
Write-Host "========== TASKS STAGE 2 INTEGRATION CREATED ==========" -ForegroundColor Green
Write-Host "New provider: src\components\tasks\tasks-provider.tsx"
Write-Host "Updated Customers ID resolver: src\components\customers\customers-provider.tsx"
Write-Host "Updated provider composition: src\components\auth\backend-shell.tsx"
Write-Host "Updated Tasks interface: src\components\tasks\tasks-module.tsx"
Write-Host "Updated task statuses: src\components\tasks\types.ts"
Write-Host "Updated Dashboard overdue workflows: src\Dashboard.tsx"
Write-Host "Backup: $backupDir"
Write-Host "Supabase schema modified: NO"
Write-Host "Database records modified: NO"
Write-Host "Local task records imported: NO"
Write-Host "" 
Write-Host "Next: run npm run format on the six changed source files, then npm run typecheck and npm run lint."
