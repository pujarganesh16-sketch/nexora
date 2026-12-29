import { useEffect, useMemo, useState } from "react"
import type { SubmitEvent } from "react"
import {
  Copy,
  Eye,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Workflow as WorkflowIcon,
} from "lucide-react"
import { toast } from "sonner"

import { useOptionalNexoraOrganization } from "@/components/auth/backend-shell"
import { backendConfigured } from "@/lib/backend/client"
import {
  archiveWorkflowDefinition,
  listWorkflowDefinitions,
  saveWorkflowDefinition,
  startWorkflowExecution,
} from "@/lib/backend/workflowAutomation"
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
import { executeActions, matchesWorkflow } from "./engine"
import { WorkflowAutomationPanel } from "./workflow-automation-panel"
import {
  createId,
  loadExecutions,
  loadWorkflows,
  saveExecutions,
  saveWorkflows,
  WORKFLOW_STORAGE_KEY,
  EXECUTION_STORAGE_KEY,
} from "./persistence"
import { triggers } from "./types"
import type {
  Action,
  Condition,
  Trigger,
  Workflow,
  WorkflowEvent,
  WorkflowExecution,
} from "./types"

type WorkflowTemplateFields = "id" | "createdAt" | "updatedAt"
type WorkflowTemplate = Omit<Workflow, WorkflowTemplateFields>

const starterTemplates: WorkflowTemplate[] = [
  {
    name: "Urgent tasks need review",
    description: "Create a review task whenever an urgent task is created.",
    enabled: true,
    trigger: "Task created",
    conditionLogic: "AND",
    conditions: [{ id: "template-c1", field: "taskPriority", operator: "is", value: "Urgent" }],
    actions: [
      {
        id: "template-a1",
        type: "Create task",
        title: "Review urgent task",
        assignee: "Operations",
        priority: "High",
      },
      {
        id: "template-a2",
        type: "Create in-app notification",
        title: "Urgent task created",
        message: "An urgent task needs attention.",
      },
    ],
    version: 1,
  },
  {
    name: "Notify when an invoice is paid",
    description: "Create a notification when an invoice becomes paid.",
    enabled: true,
    trigger: "Invoice status changed",
    conditionLogic: "AND",
    conditions: [{ id: "template-c2", field: "invoiceStatus", operator: "is", value: "Paid" }],
    actions: [
      {
        id: "template-a3",
        type: "Create in-app notification",
        title: "Invoice paid",
        message: "An invoice status changed to Paid.",
      },
    ],
    version: 1,
  },
]

const emptyWorkflow: WorkflowTemplate = {
  name: "",
  description: "",
  enabled: true,
  trigger: "Task created",
  conditionLogic: "AND",
  conditions: [],
  actions: [],
  version: 1,
}

function defaultCondition(): Condition {
  return { id: createId("condition"), field: "taskPriority", operator: "is", value: "" }
}

function defaultAction(): Action {
  return {
    id: createId("action"),
    type: "Record workflow execution",
  }
}

function readStoredArray(storageKey: string): unknown[] | null {
  const raw = window.localStorage.getItem(storageKey)

  try {
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function createWorkflowTask(
  action: Extract<Action, { type: "Create task" }>,
  workflow: Workflow,
): void {
  const tasks = readStoredArray("nexora.tasks.v1") ?? []
  const now = new Date().toISOString()

  tasks.push({
    id: createId("task"),
    title: action.title,
    description: "Created by workflow",
    priority: action.priority,
    status: "To Do",
    assignee: action.assignee,
    dueDate: "",
    customerId: "",
    createdAt: now,
    updatedAt: now,
    activity: [
      {
        id: createId("activity"),
        type: "Created",
        detail: `Created by ${workflow.name}`,
        createdAt: now,
      },
    ],
  })

  window.localStorage.setItem("nexora.tasks.v1", JSON.stringify(tasks))
}

function updateWorkflowTaskStatus(
  action: Extract<Action, { type: "Update task status" }>,
  event: WorkflowEvent,
): void {
  const tasks = readStoredArray("nexora.tasks.v1")
  const rawTaskId: unknown = event.data.taskId

  if (!tasks || typeof rawTaskId !== "string" || rawTaskId.trim() === "") {
    return
  }

  const next = tasks.map((task) => {
    if (!task || typeof task !== "object") return task

    const item = task as Record<string, unknown>

    return item.id === rawTaskId
      ? { ...item, status: action.status, updatedAt: new Date().toISOString() }
      : item
  })

  window.localStorage.setItem("nexora.tasks.v1", JSON.stringify(next))
}

function createWorkflowNotification(
  action: Extract<Action, { type: "Create in-app notification" }>,
): void {
  const notifications = readStoredArray("nexora.notifications.v1") ?? []

  notifications.unshift({
    id: createId("notification"),
    title: action.title,
    message: action.message,
    createdAt: new Date().toISOString(),
    read: false,
  })

  window.localStorage.setItem("nexora.notifications.v1", JSON.stringify(notifications))
}

function applyWorkflowAction(action: Action, workflow: Workflow, event: WorkflowEvent): void {
  switch (action.type) {
    case "Create task":
      createWorkflowTask(action, workflow)
      return

    case "Update task status":
      updateWorkflowTaskStatus(action, event)
      return

    case "Create in-app notification":
      createWorkflowNotification(action)
      return

    default:
      return
  }
}
export function WorkflowsModule() {
  const organizationId = useOptionalNexoraOrganization()?.activeMembership.organization_id ?? null
  const [workflows, setWorkflows] = useState<Workflow[]>(() =>
    backendConfigured ? [] : loadWorkflows(),
  )
  const [executions, setExecutions] = useState<WorkflowExecution[]>(() =>
    backendConfigured ? [] : loadExecutions(),
  )
  const [remoteLoading, setRemoteLoading] = useState(backendConfigured)
  const [remoteError, setRemoteError] = useState("")
  const [search, setSearch] = useState("")
  const [enabledFilter, setEnabledFilter] = useState("All")
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Workflow | null>(null)
  const [draft, setDraft] = useState<WorkflowTemplate>(emptyWorkflow)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyWorkflow, setHistoryWorkflow] = useState<Workflow | null>(null)
  const [deleteWorkflow, setDeleteWorkflow] = useState<Workflow | null>(null)

  useEffect(() => {
    if (!backendConfigured && !saveWorkflows(workflows)) {
      toast.error("Could not save workflow definitions.")
    }
  }, [workflows])

  useEffect(() => {
    if (!backendConfigured && !saveExecutions(executions)) {
      toast.error("Could not save workflow execution history.")
    }
  }, [executions])

  useEffect(() => {
    if (!backendConfigured) return
    let active = true
    const timeout = window.setTimeout(() => {
      if (!organizationId) {
        setRemoteLoading(false)
        setRemoteError("Select an organization to load cloud workflows.")
        return
      }
      setRemoteLoading(true)
      setRemoteError("")
      void listWorkflowDefinitions(organizationId)
        .then((next) => {
          if (active) setWorkflows(next)
        })
        .catch((cause) => {
          if (active)
            setRemoteError(cause instanceof Error ? cause.message : "Unable to load workflows.")
        })
        .finally(() => {
          if (active) setRemoteLoading(false)
        })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [organizationId])

  const filtered = useMemo(
    () =>
      workflows.filter(
        (workflow) =>
          (!search.trim() ||
            `${workflow.name} ${workflow.description}`
              .toLowerCase()
              .includes(search.trim().toLowerCase())) &&
          (enabledFilter === "All" ||
            (enabledFilter === "Enabled" ? workflow.enabled : !workflow.enabled)),
      ),
    [workflows, search, enabledFilter],
  )

  function openCreate(template?: WorkflowTemplate) {
    setEditing(null)
    setDraft(
      template
        ? {
            ...template,
            conditions: template.conditions.map((c) => ({ ...c })),
            actions: template.actions.map((a) => ({ ...a })),
          }
        : emptyWorkflow,
    )
    setEditorOpen(true)
  }

  function openEdit(workflow: Workflow) {
    setEditing(workflow)
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...form } = workflow
    setDraft({
      ...form,
      conditions: form.conditions.map((condition) => ({ ...condition })),
      actions: form.actions.map((action) => ({ ...action })),
    })
    setEditorOpen(true)
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.name.trim()) {
      toast.error("Workflow name is required.")
      return
    }
    const now = new Date().toISOString()
    if (backendConfigured) {
      if (!organizationId) {
        toast.error("Select an organization before saving a workflow.")
        return
      }
      try {
        const saved = await saveWorkflowDefinition(organizationId, {
          ...(editing ?? {
            id: createId("workflow"),
            createdAt: now,
            updatedAt: now,
          }),
          ...draft,
          name: draft.name.trim(),
          updatedAt: now,
        })
        setWorkflows((current) =>
          editing
            ? current.map((workflow) => (workflow.id === editing.id ? saved : workflow))
            : [...current, saved],
        )
        setEditorOpen(false)
        toast.success(editing ? "Workflow updated." : "Workflow created.")
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Unable to save workflow.")
      }
      return
    }

    if (editing) {
      setWorkflows((current) =>
        current.map((workflow) =>
          workflow.id === editing.id
            ? { ...workflow, ...draft, name: draft.name.trim(), updatedAt: now }
            : workflow,
        ),
      )
      toast.success("Workflow updated.")
    } else {
      setWorkflows((current) => [
        ...current,
        {
          ...draft,
          id: createId("workflow"),
          name: draft.name.trim(),
          createdAt: now,
          updatedAt: now,
        },
      ])
      toast.success("Workflow created.")
    }
    setEditorOpen(false)
  }

  async function duplicate(workflow: Workflow) {
    const now = new Date().toISOString()
    const copy: Workflow = {
      ...workflow,
      id: createId("workflow"),
      name: `${workflow.name} Copy`,
      enabled: false,
      conditions: workflow.conditions.map((condition) => ({
        ...condition,
        id: createId("condition"),
      })),
      actions: workflow.actions.map((action) => ({ ...action, id: createId("action") })),
      createdAt: now,
      updatedAt: now,
    }
    if (backendConfigured) {
      if (!organizationId) {
        toast.error("Select an organization before duplicating a workflow.")
        return
      }
      try {
        const saved = await saveWorkflowDefinition(organizationId, copy)
        setWorkflows((current) => [...current, saved])
        toast.success("Workflow duplicated.")
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Unable to duplicate workflow.")
      }
      return
    }
    setWorkflows((current) => [...current, copy])
  }

  async function toggle(workflow: Workflow) {
    const updated = { ...workflow, enabled: !workflow.enabled, updatedAt: new Date().toISOString() }
    if (backendConfigured) {
      if (!organizationId) {
        toast.error("Select an organization before changing a workflow.")
        return
      }
      try {
        const saved = await saveWorkflowDefinition(organizationId, updated)
        setWorkflows((current) => current.map((item) => (item.id === workflow.id ? saved : item)))
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Unable to update workflow.")
      }
      return
    }
    setWorkflows((current) => current.map((item) => (item.id === workflow.id ? updated : item)))
  }

  function recordExecution(
    workflow: Workflow,
    status: "Success" | "Failure",
    detail: string,
    eventKey: string,
  ) {
    setExecutions((current) =>
      [
        {
          id: createId("execution"),
          workflowId: workflow.id,
          workflowName: workflow.name,
          status,
          startedAt: new Date().toISOString(),
          detail,
          eventKey,
        },
        ...current,
      ].slice(0, 200),
    )
  }

  function applyActions(workflow: Workflow, event: WorkflowEvent) {
    workflow.actions.forEach((action) => {
      applyWorkflowAction(action, workflow, event)
    })
  }
  async function testRun(workflow: Workflow) {
    const event: WorkflowEvent = {
      key: `manual:${workflow.id}:${new Date().toISOString()}`,
      trigger: workflow.trigger,
      data: {
        taskPriority: "Urgent",
        taskStatus: "To Do",
        taskAssignee: "Operations",
        taskId: "",
        invoiceStatus: "Paid",
        invoiceAmount: "10000",
        customerAssociation: "Associated",
      },
    }
    if (backendConfigured) {
      if (!organizationId) {
        toast.error("Select an organization before starting a test run.")
        return
      }
      if (workflow.actions.some((action) => action.type === "Update task status")) {
        toast.info("Run this workflow from a task event to test its status action.")
        return
      }
      if (!matchesWorkflow(workflow, event)) {
        toast.info("Test event did not match the workflow conditions.")
        return
      }
      try {
        await startWorkflowExecution(
          organizationId,
          workflow.id,
          event,
          `${workflow.id}:${event.key}`,
        )
        toast.success("Cloud test run queued.")
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Unable to start test run.")
      }
      return
    }
    if (!matchesWorkflow(workflow, event)) {
      recordExecution(
        workflow,
        "Failure",
        "Test event did not match workflow conditions.",
        event.key,
      )
      toast.info("Test did not match the workflow conditions.")
      return
    }
    const result = executeActions(workflow, event)
    if (result.skipped) {
      recordExecution(workflow, "Failure", "Duplicate event prevented.", event.key)
      toast.info("Duplicate event prevented.")
      return
    }
    try {
      applyActions(workflow, event)
      recordExecution(
        workflow,
        "Success",
        `Test run completed with ${workflow.actions.length} action(s).`,
        event.key,
      )
      toast.success("Test run completed.")
    } catch {
      recordExecution(workflow, "Failure", "One or more actions could not be applied.", event.key)
      toast.error("Test run failed.")
    }
  }

  const workflowExecutions = historyWorkflow
    ? executions.filter((execution) => execution.workflowId === historyWorkflow.id)
    : []

  return (
    <div>
      <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-[29px]">Workflow Automation</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {backendConfigured
              ? "Manage organization workflows. Events run through the cloud workflow engine."
              : "Automate routine operational steps for this offline workspace."}
          </p>
        </div>
        <Button onClick={() => openCreate()} disabled={backendConfigured && !organizationId}>
          <Plus size={15} />
          Create workflow
        </Button>
      </div>

      <WorkflowAutomationPanel />

      {remoteError && <p className="mb-4 text-sm text-destructive">{remoteError}</p>}
      {backendConfigured && remoteLoading && (
        <p className="mb-4 text-sm text-muted-foreground">Loading organization workflows...</p>
      )}

      <div className="mb-5 grid gap-3 md:grid-cols-3">
        {starterTemplates.map((template) => (
          <Card key={template.name}>
            <CardContent className="p-4">
              <h2 className="font-semibold">{template.name}</h2>
              <p className="mt-1 min-h-10 text-xs leading-relaxed text-muted-foreground">
                {template.description}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => openCreate(template)}
              >
                Use template
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-[1fr_180px]">
          <div className="relative">
            <Search
              size={15}
              className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label="Search workflows"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search workflows..."
              className="pl-9"
            />
          </div>
          <select
            aria-label="Filter workflows"
            value={enabledFilter}
            onChange={(event) => setEnabledFilter(event.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option>All</option>
            <option>Enabled</option>
            <option>Disabled</option>
          </select>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="p-12 text-center">
              <WorkflowIcon className="mx-auto mb-3 text-muted-foreground" />
              <h2 className="font-semibold">No workflows found</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Create a workflow or use a starter template.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Workflow</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((workflow) => (
                  <TableRow key={workflow.id}>
                    <TableCell>
                      <p className="font-medium">{workflow.name}</p>
                      <p className="text-xs text-muted-foreground">{workflow.description}</p>
                    </TableCell>
                    <TableCell>{workflow.trigger}</TableCell>
                    <TableCell>
                      <Button variant="outline" size="sm" onClick={() => toggle(workflow)}>
                        {workflow.enabled ? "Enabled" : "Disabled"}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Test ${workflow.name}`}
                          onClick={() => void testRun(workflow)}
                        >
                          <Play size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit ${workflow.name}`}
                          onClick={() => openEdit(workflow)}
                        >
                          <Pencil size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Duplicate ${workflow.name}`}
                          onClick={() => void duplicate(workflow)}
                        >
                          <Copy size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`History ${workflow.name}`}
                          onClick={() => {
                            setHistoryWorkflow(workflow)
                            setHistoryOpen(true)
                          }}
                        >
                          <Eye size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${workflow.name}`}
                          onClick={() => setDeleteWorkflow(workflow)}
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

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit workflow" : "Create workflow"}</DialogTitle>
            <DialogDescription>
              Configure one trigger, optional conditions and actions.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-medium">
                Name
                <Input
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm font-medium">
                <span>Trigger</span>
                <select
                  aria-label="Workflow trigger"
                  value={draft.trigger}
                  onChange={(event) =>
                    setDraft({ ...draft, trigger: event.target.value as Trigger })
                  }
                  className="h-9 rounded-md border border-input bg-background px-3"
                >
                  {triggers.map((trigger) => (
                    <option key={trigger}>{trigger}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="grid gap-1 text-sm font-medium">
              <span>Description</span>
              <textarea
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                className="min-h-20 rounded-md border border-input bg-background p-3 text-sm"
              />
            </label>

            <section className="rounded-lg border p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-semibold">When this happens</h2>
              </div>
              <div className="rounded-md bg-muted/50 p-3 text-sm">{draft.trigger}</div>
            </section>

            <section className="rounded-lg border p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-semibold">Only continue if</h2>
                <select
                  aria-label="Condition logic"
                  value={draft.conditionLogic}
                  onChange={(event) =>
                    setDraft({ ...draft, conditionLogic: event.target.value as "AND" | "OR" })
                  }
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option>AND</option>
                  <option>OR</option>
                </select>
              </div>
              {draft.conditions.map((condition, index) => (
                <div
                  key={condition.id}
                  className="mb-2 grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_120px_1fr_auto]"
                >
                  <select
                    aria-label={`Condition field ${index + 1}`}
                    value={condition.field}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        conditions: draft.conditions.map((item) =>
                          item.id === condition.id
                            ? { ...item, field: event.target.value as Condition["field"] }
                            : item,
                        ),
                      })
                    }
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  >
                    <option value="taskPriority">Task priority</option>
                    <option value="taskStatus">Task status</option>
                    <option value="taskAssignee">Task assignee</option>
                    <option value="invoiceStatus">Invoice status</option>
                    <option value="invoiceAmount">Invoice amount</option>
                    <option value="customerAssociation">Customer association</option>
                  </select>
                  <select
                    aria-label={`Condition operator ${index + 1}`}
                    value={condition.operator}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        conditions: draft.conditions.map((item) =>
                          item.id === condition.id
                            ? { ...item, operator: event.target.value as Condition["operator"] }
                            : item,
                        ),
                      })
                    }
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  >
                    <option value="is">is</option>
                    <option value="isNot">is not</option>
                    <option value="contains">contains</option>
                    <option value="greaterThan">greater than</option>
                    <option value="lessThan">less than</option>
                  </select>
                  <Input
                    aria-label={`Condition value ${index + 1}`}
                    value={condition.value}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        conditions: draft.conditions.map((item) =>
                          item.id === condition.id ? { ...item, value: event.target.value } : item,
                        ),
                      })
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove condition ${index + 1}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        conditions: draft.conditions.filter((item) => item.id !== condition.id),
                      })
                    }
                  >
                    <Trash2 size={15} />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDraft({ ...draft, conditions: [...draft.conditions, defaultCondition()] })
                }
              >
                <Plus size={14} />
                Add condition
              </Button>
            </section>

            <section className="rounded-lg border p-4">
              <h2 className="mb-3 font-semibold">Then perform</h2>
              {draft.actions.map((action, index) => (
                <div key={action.id} className="mb-2 grid gap-2 rounded-md border p-3">
                  <div className="flex gap-2">
                    <select
                      aria-label={`Action ${index + 1}`}
                      value={action.type}
                      onChange={(event) => {
                        const type = event.target.value
                        let next: Action
                        switch (type) {
                          case "Create task":
                            next = {
                              id: action.id,
                              type: "Create task",
                              title: "Follow-up task",
                              assignee: "",
                              priority: "Medium",
                            }
                            break
                          case "Update task status":
                            next = {
                              id: action.id,
                              type: "Update task status",
                              status: "In Progress",
                            }
                            break
                          case "Create in-app notification":
                            next = {
                              id: action.id,
                              type: "Create in-app notification",
                              title: "Workflow notification",
                              message: "",
                            }
                            break
                          default:
                            next = { id: action.id, type: "Record workflow execution" }
                        }
                        setDraft({
                          ...draft,
                          actions: draft.actions.map((item) =>
                            item.id === action.id ? next : item,
                          ),
                        })
                      }}
                      className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option>Record workflow execution</option>
                      <option>Create task</option>
                      <option>Update task status</option>
                      <option>Create in-app notification</option>
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove action ${index + 1}`}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          actions: draft.actions.filter((item) => item.id !== action.id),
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </Button>
                  </div>
                  {action.type === "Create task" && (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        aria-label="Action task title"
                        value={action.title}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            actions: draft.actions.map((item) =>
                              item.id === action.id && item.type === "Create task"
                                ? { ...item, title: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                      <Input
                        aria-label="Action assignee"
                        value={action.assignee}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            actions: draft.actions.map((item) =>
                              item.id === action.id && item.type === "Create task"
                                ? { ...item, assignee: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                      <Input
                        aria-label="Action priority"
                        value={action.priority}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            actions: draft.actions.map((item) =>
                              item.id === action.id && item.type === "Create task"
                                ? { ...item, priority: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </div>
                  )}
                  {action.type === "Update task status" && (
                    <Input
                      aria-label="Action status"
                      value={action.status}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          actions: draft.actions.map((item) =>
                            item.id === action.id && item.type === "Update task status"
                              ? { ...item, status: event.target.value }
                              : item,
                          ),
                        })
                      }
                    />
                  )}
                  {action.type === "Create in-app notification" && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Input
                        aria-label="Notification title"
                        value={action.title}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            actions: draft.actions.map((item) =>
                              item.id === action.id && item.type === "Create in-app notification"
                                ? { ...item, title: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                      <Input
                        aria-label="Notification message"
                        value={action.message}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            actions: draft.actions.map((item) =>
                              item.id === action.id && item.type === "Create in-app notification"
                                ? { ...item, message: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDraft({ ...draft, actions: [...draft.actions, defaultAction()] })}
              >
                <Plus size={14} />
                Add action
              </Button>
            </section>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">{editing ? "Save workflow" : "Create workflow"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Execution history</DialogTitle>
            <DialogDescription>{historyWorkflow?.name}</DialogDescription>
          </DialogHeader>
          {workflowExecutions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No executions yet.</p>
          ) : (
            <ol className="space-y-3">
              {workflowExecutions.map((execution) => (
                <li key={execution.id} className="rounded-md border p-3">
                  <div className="flex justify-between text-sm">
                    <b>{execution.status}</b>
                    <span className="text-muted-foreground">
                      {new Date(execution.startedAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-sm">{execution.detail}</p>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteWorkflow} onOpenChange={(open) => !open && setDeleteWorkflow(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {backendConfigured ? "Archive workflow?" : "Delete workflow?"}
            </DialogTitle>
            <DialogDescription>
              {backendConfigured
                ? "Archive this workflow definition. Its version history will be retained."
                : "This removes the workflow definition. Execution history remains available locally."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteWorkflow(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (!deleteWorkflow) return
                if (backendConfigured) {
                  if (!organizationId) {
                    toast.error("Select an organization before archiving a workflow.")
                    return
                  }
                  void archiveWorkflowDefinition(organizationId, deleteWorkflow.id)
                    .then(() => {
                      setWorkflows((current) =>
                        current.filter((workflow) => workflow.id !== deleteWorkflow.id),
                      )
                      setDeleteWorkflow(null)
                      toast.success("Workflow archived.")
                    })
                    .catch((cause) =>
                      toast.error(
                        cause instanceof Error ? cause.message : "Unable to archive workflow.",
                      ),
                    )
                  return
                }
                setWorkflows((current) =>
                  current.filter((workflow) => workflow.id !== deleteWorkflow.id),
                )
                setDeleteWorkflow(null)
                toast.success("Workflow deleted.")
              }}
            >
              {backendConfigured ? "Archive workflow" : "Delete workflow"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <output className="hidden" aria-label="workflow-storage-keys">
        {WORKFLOW_STORAGE_KEY} {EXECUTION_STORAGE_KEY}
      </output>
    </div>
  )
}
