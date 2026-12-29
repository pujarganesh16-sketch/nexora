import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
  resolveBackendTaskId: (taskId: string) => string | null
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
    customerId:
      linkedCustomer?.id ?? (record.customerId ? fallbackCustomerId || record.customerId : ""),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    activity: record.activity.map((item) => ({ ...item })),
  }
}

function mergeActivity(existing: TaskActivity[], incoming: BackendTaskActivity[]): TaskActivity[] {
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
  const scopeKey = backendEnabled ? organizationId : null

  const [tasks, setTasks] = useState<Task[]>(() =>
    backendEnabled ? [] : readLocalTaskSnapshot().tasks,
  )
  const [taskScopeKey, setTaskScopeKey] = useState<string | null>(scopeKey)
  const [loading, setLoading] = useState(backendEnabled)
  const [error, setError] = useState<string | null>(null)
  const [cacheWarning, setCacheWarning] = useState<string | null>(null)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [importing, setImporting] = useState(false)
  const [idMap, setIdMap] = useState<Record<string, string>>({})
  const requestGeneration = useRef(0)
  const activeScope = useRef(scopeKey)
  const scopeMatches = taskScopeKey === scopeKey
  const visibleTasks = useMemo(() => (scopeMatches ? tasks : []), [scopeMatches, tasks])
  const visibleIdMap = useMemo(() => (scopeMatches ? idMap : {}), [scopeMatches, idMap])

  const refresh = useCallback(async () => {
    if (activeScope.current !== scopeKey) return
    const request = ++requestGeneration.current
    if (!backendEnabled || !organizationId) {
      const snapshot = readLocalTaskSnapshot()
      if (!snapshot.valid) {
        if (request !== requestGeneration.current) return
        setError("Local task data is invalid or unreadable. It has not been overwritten.")
        setLoading(false)
        return
      }
      if (request !== requestGeneration.current) return
      setTaskScopeKey(null)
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
      const savedIdMap = readTaskIdMap(organizationId)
      const remoteRecords = await listBackendTasks(organizationId)
      if (request !== requestGeneration.current) return
      const remoteTasks = mapRemoteTasks(
        remoteRecords,
        savedIdMap,
        customers,
        resolveBackendCustomerId,
      )
      const migrationMarked = window.localStorage.getItem(taskMigrationKey(organizationId)) !== null
      // The legacy snapshot has no organization ownership. Detect it only to
      // offer the explicit import flow; never merge it into a cloud task list.
      const legacySnapshot = migrationMarked ? null : readLocalTaskSnapshot()
      const needsImport = Boolean(legacySnapshot?.valid && legacySnapshot.tasks.length > 0)

      setIdMap(savedIdMap)
      setMigrationRequired(needsImport)
      setTaskScopeKey(organizationId)
      setTasks(remoteTasks)
      setCacheWarning(null)
    } catch (cause) {
      if (request !== requestGeneration.current) return
      setError(cause instanceof Error ? cause.message : "Unable to load tasks from this workspace.")
      setTasks([])
      setIdMap({})
      setMigrationRequired(false)
    } finally {
      if (request === requestGeneration.current) setLoading(false)
    }
  }, [backendEnabled, organizationId, scopeKey, customers, resolveBackendCustomerId])

  useEffect(() => {
    activeScope.current = scopeKey
    setTaskScopeKey(scopeKey)
    setTasks(scopeKey === null ? readLocalTaskSnapshot().tasks : [])
    setIdMap({})
    setError(null)
    setCacheWarning(null)
    setMigrationRequired(false)
    setLoading(scopeKey !== null)
    return () => {
      requestGeneration.current += 1
    }
  }, [scopeKey])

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
      throw new Error(
        "The customer connection is not ready. Refresh Customers before saving linked tasks.",
      )
    }
    if (backendEnabled && customersMigrationRequired) {
      throw new Error(
        "Import your existing browser customers before importing or editing linked tasks.",
      )
    }
  }, [
    loading,
    error,
    migrationRequired,
    backendEnabled,
    customersLoading,
    customersError,
    customersMigrationRequired,
  ])

  const updateLocalState = useCallback(
    (next: Task[]) => {
      if (activeScope.current !== scopeKey) return
      if (backendEnabled) {
        setTasks(next)
        setCacheWarning(null)
        return
      }

      if (!persistTaskCache(next)) {
        throw new Error("Could not save task data in this browser. The task list was not changed.")
      }
      setTasks(next)
    },
    [backendEnabled, scopeKey],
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
    [
      assertWritable,
      backendEnabled,
      organizationId,
      resolveBackendCustomerId,
      customers,
      tasks,
      updateLocalState,
    ],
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
    [
      assertWritable,
      tasks,
      backendEnabled,
      organizationId,
      idMap,
      resolveBackendCustomerId,
      customers,
      updateLocalState,
      refresh,
    ],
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
      throw new Error(
        "Tasks are still loading or importing. Try again when the current operation finishes.",
      )
    }
    if (customersLoading) {
      throw new Error(
        "Customers are still loading. Import tasks after the customer workspace has loaded.",
      )
    }
    if (customersError) {
      throw new Error(
        "The customer connection is not ready. Refresh Customers before importing linked tasks.",
      )
    }
    if (customersMigrationRequired) {
      throw new Error("Import your existing browser customers first, then retry the Tasks import.")
    }

    const requestScope = scopeKey
    const isCurrentScope = () => activeScope.current === requestScope
    setImporting(true)
    setError(null)
    try {
      const snapshot = readLocalTaskSnapshot()
      if (!snapshot.valid) {
        throw new Error(
          "Local task data is invalid or unreadable. Import stopped without changing it.",
        )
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
        if (isCurrentScope()) setMigrationRequired(false)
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
          if (isCurrentScope()) setIdMap(currentIdMap)
        },
      )
      currentIdMap = result.idMap
      writeTaskIdMap(organizationId, currentIdMap)

      const remoteRecords = await listBackendTasks(organizationId)
      if (!isCurrentScope()) {
        return {
          tasksImported: result.tasksImported,
          activitiesImported: result.activitiesImported,
        }
      }
      setIdMap(currentIdMap)
      const remoteTasks = mapRemoteTasks(
        remoteRecords,
        currentIdMap,
        customers,
        resolveBackendCustomerId,
      )
      window.localStorage.setItem(taskMigrationKey(organizationId), new Date().toISOString())

      setTasks(remoteTasks)
      setMigrationRequired(false)
      setCacheWarning(null)
      return {
        tasksImported: result.tasksImported,
        activitiesImported: result.activitiesImported,
      }
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Task import failed. Existing browser data was preserved."
      if (isCurrentScope()) setError(message)
      throw cause instanceof Error ? cause : new Error(message)
    } finally {
      if (isCurrentScope()) {
        setImporting(false)
        setLoading(false)
      }
    }
  }, [
    backendEnabled,
    organizationId,
    scopeKey,
    loading,
    importing,
    customersLoading,
    customersError,
    customersMigrationRequired,
    resolveBackendCustomerId,
    refresh,
    customers,
  ])

  const resolveBackendTaskId = useCallback(
    (taskId: string): string | null => {
      if (!taskId) return null
      const remoteId = visibleIdMap[taskId] ?? taskId
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        remoteId,
      )
        ? remoteId
        : null
    },
    [visibleIdMap],
  )

  const value = useMemo<TaskContextValue>(
    () => ({
      tasks: visibleTasks,
      loading: scopeMatches ? loading : backendEnabled,
      error: scopeMatches ? error : null,
      cacheWarning: scopeMatches ? cacheWarning : null,
      backendEnabled,
      migrationRequired: scopeMatches && migrationRequired,
      importing: scopeMatches && importing,
      canWrite:
        scopeMatches &&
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
      resolveBackendTaskId,
    }),
    [
      visibleTasks,
      scopeMatches,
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
      resolveBackendTaskId,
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
