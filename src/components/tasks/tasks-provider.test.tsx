import { act, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { BackendTaskRecord } from "@/lib/backend/tasks"
import type { Task } from "./types"

const providerMocks = vi.hoisted(() => ({
  backendConfigured: true,
  listBackendTasks: vi.fn(),
  createBackendTask: vi.fn(),
  updateBackendTask: vi.fn(),
  deleteBackendTask: vi.fn(),
  importLegacyTasks: vi.fn(),
  customerContext: {
    customers: [] as Array<{ id: string; name: string }>,
    loading: false,
    error: null as string | null,
    migrationRequired: false,
    resolveBackendCustomerId: (_id: string) => null,
  },
}))

vi.mock("@/lib/backend/client", () => ({
  get backendConfigured() {
    return providerMocks.backendConfigured
  },
}))

vi.mock("@/lib/backend/tasks", () => ({
  listTasks: providerMocks.listBackendTasks,
  createTask: providerMocks.createBackendTask,
  updateTask: providerMocks.updateBackendTask,
  deleteTask: providerMocks.deleteBackendTask,
  importLegacyTasks: providerMocks.importLegacyTasks,
}))

vi.mock("@/components/customers/customers-provider", () => ({
  useCustomers: () => providerMocks.customerContext,
}))

import { TasksProvider, useTasks } from "./tasks-provider"
import { saveTasks, TASK_STORAGE_KEY } from "./persistence"

const legacyTask: Task = {
  id: "legacy-task-1",
  title: "Browser-only task",
  description: "Unscoped legacy task",
  priority: "Medium",
  status: "To Do",
  assignee: "",
  dueDate: "",
  customerId: "",
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
  activity: [],
}

function remoteTask(id: string, title: string): BackendTaskRecord {
  return {
    id,
    organizationId: "",
    customerId: "",
    title,
    description: "",
    status: "todo",
    priority: "medium",
    assigneeName: "",
    dueDate: "",
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-29T10:00:00.000Z",
    activity: [],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function Probe() {
  const value = useTasks()
  return (
    <output data-testid="task-provider-state">
      {JSON.stringify({
        tasks: value.tasks.map((task) => task.title),
        loading: value.loading,
        error: value.error,
        migrationRequired: value.migrationRequired,
      })}
    </output>
  )
}

function renderProvider(organizationId: string | null) {
  return render(
    <TasksProvider organizationId={organizationId}>
      <Probe />
    </TasksProvider>,
  )
}

function state() {
  return JSON.parse(screen.getByTestId("task-provider-state").textContent ?? "{}") as {
    tasks: string[]
    loading: boolean
    error: string | null
    migrationRequired: boolean
  }
}

describe("TasksProvider organization isolation", () => {
  beforeEach(() => {
    window.localStorage.clear()
    providerMocks.backendConfigured = true
    providerMocks.listBackendTasks.mockReset()
    providerMocks.createBackendTask.mockReset()
    providerMocks.updateBackendTask.mockReset()
    providerMocks.deleteBackendTask.mockReset()
    providerMocks.importLegacyTasks.mockReset()
  })

  it("does not show the shared legacy snapshot during initial cloud loading", async () => {
    saveTasks([legacyTask])
    const request = deferred<BackendTaskRecord[]>()
    providerMocks.listBackendTasks.mockReturnValue(request.promise)

    renderProvider("org-a")
    expect(state()).toEqual({ tasks: [], loading: true, error: null, migrationRequired: false })

    await act(async () => request.resolve([remoteTask("remote-a", "Workspace A task")]))
    await waitFor(() => expect(state().tasks).toEqual(["Workspace A task"]))
    expect(state().migrationRequired).toBe(true)
    expect(state().tasks).not.toContain(legacyTask.title)
  })

  it("clears organization A tasks and ignores its delayed response after switching to B", async () => {
    const requestA = deferred<BackendTaskRecord[]>()
    const requestB = deferred<BackendTaskRecord[]>()
    providerMocks.listBackendTasks.mockImplementation((organizationId: string) =>
      organizationId === "org-a" ? requestA.promise : requestB.promise,
    )

    const view = renderProvider("org-a")
    await act(async () => requestA.resolve([remoteTask("remote-a", "Workspace A task")]))
    await waitFor(() => expect(state().tasks).toEqual(["Workspace A task"]))

    view.rerender(
      <TasksProvider organizationId="org-b">
        <Probe />
      </TasksProvider>,
    )
    expect(state()).toEqual({ tasks: [], loading: true, error: null, migrationRequired: false })
    await waitFor(() => expect(providerMocks.listBackendTasks).toHaveBeenCalledWith("org-b"))

    await act(async () => requestB.resolve([remoteTask("remote-b", "Workspace B task")]))
    await waitFor(() => expect(state().tasks).toEqual(["Workspace B task"]))
    await act(async () => requestA.resolve([remoteTask("remote-a-late", "Late A task")]))
    expect(state().tasks).toEqual(["Workspace B task"])
  })

  it("does not fall back to unscoped browser tasks after a cloud fetch failure", async () => {
    saveTasks([legacyTask])
    providerMocks.listBackendTasks.mockRejectedValue(new Error("Workspace unavailable"))

    renderProvider("org-a")
    await waitFor(() => expect(state().loading).toBe(false))
    expect(state()).toEqual({
      tasks: [],
      loading: false,
      error: "Workspace unavailable",
      migrationRequired: false,
    })
  })

  it("preserves the shared browser task list when backend mode is disabled", async () => {
    saveTasks([legacyTask])
    providerMocks.backendConfigured = false

    renderProvider(null)
    await waitFor(() => expect(state().loading).toBe(false))
    expect(state().tasks).toEqual([legacyTask.title])
    expect(providerMocks.listBackendTasks).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(TASK_STORAGE_KEY)).not.toBeNull()
  })
})
