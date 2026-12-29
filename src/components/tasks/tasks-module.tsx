import { useMemo, useState } from "react"
import type { SubmitEvent } from "react"
import { CheckCircle2, Eye, Pencil, Plus, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useTasks } from "./tasks-provider"
import { useCustomers } from "@/components/customers/customers-provider"
import { useOptionalNexoraOrganization } from "@/components/auth/backend-shell"
import { backendConfigured } from "@/lib/backend/client"
import { taskPriorities, taskStatuses } from "./types"
import type { Task, TaskPriority, TaskStatus } from "./types"
import { dispatchWorkflowEvent } from "@/components/workflows/runtime"
import { taskCreatedEvent, taskStatusChangedEvent } from "@/components/workflows/events"

type FormState = {
  title: string
  description: string
  priority: TaskPriority
  status: TaskStatus
  assignee: string
  dueDate: string
  customerId: string
}

const emptyForm: FormState = {
  title: "",
  description: "",
  priority: "Medium",
  status: "To Do",
  assignee: "",
  dueDate: "",
  customerId: "",
}

function formatDate(value: string) {
  if (!value) return "No due date"
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime())
    ? "Invalid date"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date)
}

function formatTimestamp(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? "Unknown"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
}

function isOverdue(task: Task) {
  return (
    task.status !== "Completed" &&
    task.status !== "Cancelled" &&
    !!task.dueDate &&
    new Date(`${task.dueDate}T23:59:59`).getTime() < Date.now()
  )
}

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
    resolveBackendTaskId,
    refresh,
    importLocalTasks,
    createTask,
    updateTask,
    deleteTask,
  } = useTasks()
  const organizationId = useOptionalNexoraOrganization()?.activeMembership.organization_id ?? null
  const { customers } = useCustomers()
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("All")
  const [priorityFilter, setPriorityFilter] = useState("All")
  const [assigneeFilter, setAssigneeFilter] = useState("All")
  const [customerFilter, setCustomerFilter] = useState("All")
  const [sort, setSort] = useState("due")
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)
  const [viewing, setViewing] = useState<Task | null>(null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [saving, setSaving] = useState(false)

  const assignees = useMemo(
    () =>
      [...new Set(tasks.map((task) => task.assignee).filter(Boolean))].sort((left, right) =>
        left.localeCompare(right),
      ),
    [tasks],
  )

  const filteredTasks = useMemo(() => {
    const query = search.trim().toLowerCase()
    const result = tasks.filter((task) => {
      const matchesQuery =
        !query ||
        task.title.toLowerCase().includes(query) ||
        task.description.toLowerCase().includes(query)
      return (
        matchesQuery &&
        (statusFilter === "All" || task.status === statusFilter) &&
        (priorityFilter === "All" || task.priority === priorityFilter) &&
        (assigneeFilter === "All" || task.assignee === assigneeFilter) &&
        (customerFilter === "All" ||
          (customerFilter === "Unlinked" ? !task.customerId : task.customerId === customerFilter))
      )
    })
    const priorityRank: Record<TaskPriority, number> = { Urgent: 4, High: 3, Medium: 2, Low: 1 }
    return result.sort((a, b) =>
      sort === "priority"
        ? priorityRank[b.priority] - priorityRank[a.priority]
        : (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31"),
    )
  }, [tasks, search, statusFilter, priorityFilter, assigneeFilter, customerFilter, sort])

  const metrics = {
    total: tasks.length,
    pending: tasks.filter((task) => task.status === "To Do").length,
    progress: tasks.filter((task) => task.status === "In Progress").length,
    overdue: tasks.filter(isOverdue).length,
    completed: tasks.filter((task) => task.status === "Completed").length,
  }

  function openCreate() {
    setEditing(null)
    setForm(emptyForm)
    setFormOpen(true)
  }

  function openEdit(task: Task) {
    setEditing(task)
    setForm({
      title: task.title,
      description: task.description,
      priority: task.priority,
      status: task.status,
      assignee: task.assignee,
      dueDate: task.dueDate,
      customerId: task.customerId,
    })
    setFormOpen(true)
  }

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
        const updated = await updateTask(editing.id, form)
        if (statusChanged) {
          const taskId = backendConfigured ? resolveBackendTaskId(updated.id) : updated.id
          if (taskId) {
            const workflowEvent = taskStatusChangedEvent(
              updated,
              form.status,
              updated.updatedAt,
              taskId,
              backendConfigured,
            )
            await dispatchWorkflowEvent(workflowEvent, organizationId).catch((cause: unknown) => {
              toast.error(
                cause instanceof Error
                  ? `Task saved, but its workflow event could not be sent: ${cause.message}`
                  : "Task saved, but its workflow event could not be sent.",
              )
            })
          }
        }
        toast.success("Task updated.")
      } else {
        const created = await createTask(form)
        const taskId = backendConfigured ? resolveBackendTaskId(created.id) : created.id
        if (taskId) {
          await dispatchWorkflowEvent(
            taskCreatedEvent(created, taskId, backendConfigured),
            organizationId,
          ).catch((cause: unknown) => {
            toast.error(
              cause instanceof Error
                ? `Task saved, but its workflow event could not be sent: ${cause.message}`
                : "Task saved, but its workflow event could not be sent.",
            )
          })
        }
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
      const updated = await updateTask(task.id, { ...task, status })
      const taskId = backendConfigured ? resolveBackendTaskId(updated.id) : updated.id
      if (taskId) {
        await dispatchWorkflowEvent(
          taskStatusChangedEvent(updated, status, updated.updatedAt, taskId, backendConfigured),
          organizationId,
        ).catch((cause: unknown) => {
          toast.error(
            cause instanceof Error
              ? `Task saved, but its workflow event could not be sent: ${cause.message}`
              : "Task saved, but its workflow event could not be sent.",
          )
        })
      }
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

  function customerName(id: string) {
    const customer = customers.find((item) => item.id === id)

    if (!customer) return "\u2014"

    return customer.company ? `${customer.name} \u00b7 ${customer.company}` : customer.name
  }

  return (
    <div>
      <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[29px]">
            Tasks & Operations
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Plan, assign and track operational work.
          </p>
        </div>
        <Button onClick={openCreate} disabled={!canWrite}>
          <Plus size={15} />
          New task
        </Button>
      </div>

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
                  Your browser task records are preserved. Import them into this workspace before
                  editing cloud tasks.
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => void handleImport()}
                disabled={loading || importing || Boolean(error)}
              >
                {importing ? "Importing..." : "Import local tasks"}
              </Button>
            </div>
          )}
          {cacheWarning && <p className="text-xs text-muted-foreground">{cacheWarning}</p>}
        </div>
      )}

      {backendEnabled && loading && (
        <p className="mb-4 text-xs text-muted-foreground" role="status">
          Synchronising tasks with your workspace...
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ["Total", metrics.total],
          ["Pending", metrics.pending],
          ["In progress", metrics.progress],
          ["Overdue", metrics.overdue],
          ["Completed", metrics.completed],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="mt-1 text-2xl font-semibold">{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
            <div className="relative xl:col-span-2">
              <Search
                size={15}
                className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search tasks..."
                className="pl-9"
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option>All</option>
              {taskStatuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
            <select
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(event) => setPriorityFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option>All</option>
              {taskPriorities.map((priority) => (
                <option key={priority}>{priority}</option>
              ))}
            </select>
            <select
              aria-label="Filter by assignee"
              value={assigneeFilter}
              onChange={(event) => setAssigneeFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option>All</option>
              {assignees.map((assignee) => (
                <option key={assignee}>{assignee}</option>
              ))}
            </select>
            <select
              aria-label="Filter by customer"
              value={customerFilter}
              onChange={(event) => setCustomerFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option>All</option>
              <option>Unlinked</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </select>
          </div>
          <div className="mt-3 flex justify-end">
            <select
              aria-label="Sort tasks"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="due">Sort by due date</option>
              <option value="priority">Sort by priority</option>
            </select>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardContent className="p-0">
          {filteredTasks.length === 0 ? (
            <div className="p-12 text-center">
              <CheckCircle2 className="mx-auto mb-3 text-muted-foreground" size={28} />
              <h2 className="font-semibold">No tasks found</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Create a task or adjust your filters.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Task</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Assignee</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTasks.map((task) => (
                  <TableRow key={task.id}>
                    <TableCell>
                      <button
                        className="text-left font-medium hover:underline"
                        onClick={() => setViewing(task)}
                      >
                        {task.title}
                      </button>
                    </TableCell>
                    <TableCell>
                      <select
                        aria-label={`Status for ${task.title}`}
                        value={task.status}
                        onChange={(event) =>
                          void changeStatus(task, event.target.value as TaskStatus)
                        }
                        disabled={!canWrite || saving}
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        {taskStatuses.map((status) => (
                          <option key={status}>{status}</option>
                        ))}
                      </select>
                    </TableCell>
                    <TableCell>{task.priority}</TableCell>
                    <TableCell>{task.assignee || "Unassigned"}</TableCell>
                    <TableCell>{customerName(task.customerId)}</TableCell>
                    <TableCell className={isOverdue(task) ? "text-destructive" : ""}>
                      {formatDate(task.dueDate)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`View ${task.title}`}
                          onClick={() => setViewing(task)}
                        >
                          <Eye size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${task.title}`}
                          onClick={() => openEdit(task)}
                          disabled={!canWrite || saving}
                        >
                          <Pencil size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${task.title}`}
                          onClick={() => setDeleting(task)}
                          disabled={!canWrite || saving}
                        >
                          <Trash2 size={15} />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit task" : "Create task"}</DialogTitle>
            <DialogDescription>Add operational details and ownership.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="grid gap-4">
            <label className="grid gap-1 text-sm font-medium">
              Title
              <Input
                required
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              <span>Description</span>
              <textarea
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                className="min-h-24 rounded-md border border-input bg-background p-3 text-sm"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-medium">
                <span>Priority</span>
                <select
                  aria-label="Priority"
                  value={form.priority}
                  onChange={(event) =>
                    setForm({ ...form, priority: event.target.value as TaskPriority })
                  }
                  className="h-9 rounded-md border border-input bg-background px-3"
                >
                  {taskPriorities.map((priority) => (
                    <option key={priority}>{priority}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium">
                <span>Status</span>
                <select
                  aria-label="Status"
                  value={form.status}
                  onChange={(event) =>
                    setForm({ ...form, status: event.target.value as TaskStatus })
                  }
                  className="h-9 rounded-md border border-input bg-background px-3"
                >
                  {taskStatuses.map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Assignee
                <Input
                  value={form.assignee}
                  onChange={(event) => setForm({ ...form, assignee: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Due date
                <Input
                  type="date"
                  value={form.dueDate}
                  onChange={(event) => setForm({ ...form, dueDate: event.target.value })}
                />
              </label>
            </div>
            <label className="grid gap-1 text-sm font-medium">
              <span>Linked customer</span>
              <select
                aria-label="Linked customer"
                value={form.customerId}
                onChange={(event) => setForm({ ...form, customerId: event.target.value })}
                className="h-9 rounded-md border border-input bg-background px-3"
              >
                <option value="">No customer</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !canWrite}>
                {saving ? "Saving..." : editing ? "Save changes" : "Create task"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          {viewing && (
            <>
              <DialogHeader>
                <DialogTitle>{viewing.title}</DialogTitle>
                <DialogDescription>{viewing.description || "No description"}</DialogDescription>
              </DialogHeader>
              <div className="grid gap-2 text-sm">
                <p>
                  <b>Status:</b> {viewing.status}
                </p>
                <p>
                  <b>Priority:</b> {viewing.priority}
                </p>
                <p>
                  <b>Assignee:</b> {viewing.assignee || "Unassigned"}
                </p>
                <p>
                  <b>Due:</b> {formatDate(viewing.dueDate)}
                </p>
                <p>
                  <b>Customer:</b> {customerName(viewing.customerId)}
                </p>
                <p>
                  <b>Created:</b> {formatTimestamp(viewing.createdAt)}
                </p>
                <p>
                  <b>Updated:</b> {formatTimestamp(viewing.updatedAt)}
                </p>
                <h3 className="mt-3 font-semibold">Activity</h3>
                <ol className="space-y-2">
                  {viewing.activity.map((activity) => (
                    <li key={activity.id} className="border-l-2 border-border pl-3">
                      <p className="font-medium">{activity.type}</p>
                      <p className="text-muted-foreground">{activity.detail}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatTimestamp(activity.createdAt)}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete task?</DialogTitle>
            <DialogDescription>This action cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={saving}>
              Delete task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
