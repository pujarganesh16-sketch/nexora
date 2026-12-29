import { fireEvent, render, screen, within } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Task } from "@/components/tasks/types"

const taskProvider = vi.hoisted(() => ({ useTasks: vi.fn() }))

vi.mock("@/components/tasks/tasks-provider", () => ({ useTasks: taskProvider.useTasks }))

import { DashboardOverview } from "./dashboard-overview"

function createTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Review service renewal",
    description: "Confirm the renewal details.",
    priority: "Urgent",
    status: "In Progress",
    assignee: "Operations",
    dueDate: "",
    customerId: "",
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-29T10:00:00.000Z",
    activity: [
      {
        id: "activity-1",
        type: "Created",
        detail: "Task created",
        createdAt: "2026-12-29T10:00:00.000Z",
      },
    ],
    ...overrides,
  }
}

function renderOverview() {
  const navigate = vi.fn()
  const setSearchQuery = vi.fn()
  render(<DashboardOverview navigate={navigate} searchQuery="" setSearchQuery={setSearchQuery} />)
  return { navigate, setSearchQuery }
}

beforeEach(() => {
  taskProvider.useTasks.mockReset()
})

describe("Dashboard task overview", () => {
  it("shows a loading state instead of zero-valued metrics", () => {
    taskProvider.useTasks.mockReturnValue({
      tasks: [],
      loading: true,
      error: null,
      migrationRequired: false,
      cacheWarning: null,
      refresh: vi.fn(),
    })

    renderOverview()
    expect(screen.getByRole("status", { name: "Loading task overview" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Task overview metrics")).not.toBeInTheDocument()
  })

  it("offers a clear first-task path when the workspace is empty", () => {
    taskProvider.useTasks.mockReturnValue({
      tasks: [],
      loading: false,
      error: null,
      migrationRequired: false,
      cacheWarning: null,
      refresh: vi.fn(),
    })

    const { navigate } = renderOverview()
    fireEvent.click(screen.getByRole("button", { name: "Go to tasks" }))
    expect(screen.getByRole("heading", { name: "Your task list is clear" })).toBeInTheDocument()
    expect(navigate).toHaveBeenCalledWith("Tasks")
  })

  it("shows a recoverable error without presenting empty totals as live data", () => {
    const refresh = vi.fn().mockResolvedValue(undefined)
    taskProvider.useTasks.mockReturnValue({
      tasks: [],
      loading: false,
      error: "Connection unavailable",
      migrationRequired: false,
      cacheWarning: null,
      refresh,
    })

    renderOverview()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(screen.getByRole("alert")).toHaveTextContent("Connection unavailable")
    expect(screen.getByRole("heading", { name: "Task data is unavailable" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Task overview metrics")).not.toBeInTheDocument()
    expect(refresh).toHaveBeenCalledOnce()
  })

  it("renders metrics, work queue, and activity from actual task records", () => {
    taskProvider.useTasks.mockReturnValue({
      tasks: [createTask()],
      loading: false,
      error: null,
      migrationRequired: false,
      cacheWarning: null,
      refresh: vi.fn(),
    })

    renderOverview()
    expect(
      within(screen.getByLabelText("Task overview metrics")).getByText("Open tasks"),
    ).toBeInTheDocument()
    expect(screen.getAllByText("Review service renewal")).toHaveLength(2)
    expect(screen.getByText("Urgent priority")).toBeInTheDocument()
    expect(screen.getByText("Recent task activity")).toBeInTheDocument()
    expect(screen.getByText("Created")).toBeInTheDocument()
    expect(screen.queryByText("24")).not.toBeInTheDocument()
  })

  it("distinguishes zero-result search and clears the query", () => {
    taskProvider.useTasks.mockReturnValue({
      tasks: [createTask()],
      loading: false,
      error: null,
      migrationRequired: false,
      cacheWarning: null,
      refresh: vi.fn(),
    })
    const setSearchQuery = vi.fn()
    render(
      <DashboardOverview
        navigate={vi.fn()}
        searchQuery="no-match"
        setSearchQuery={setSearchQuery}
      />,
    )

    expect(screen.getByText("No matching tasks need attention")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    expect(setSearchQuery).toHaveBeenCalledWith("")
  })

  it("exposes cache warnings as status messages alongside migration state", () => {
    taskProvider.useTasks.mockReturnValue({
      tasks: [createTask()],
      loading: false,
      error: null,
      migrationRequired: true,
      cacheWarning: "Cloud data loaded, but the local cache could not be updated.",
      refresh: vi.fn(),
    })
    renderOverview()

    expect(screen.getByText("Import your existing tasks")).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("local cache could not be updated")
  })

  it("refreshes due-date labels after local midnight", () => {
    vi.useFakeTimers()
    const start = new Date(2026, 11, 29, 23, 59, 30)
    vi.setSystemTime(start)
    taskProvider.useTasks.mockReturnValue({
      tasks: [createTask({ dueDate: "2026-12-30", priority: "Medium" })],
      loading: false,
      error: null,
      migrationRequired: false,
      cacheWarning: null,
      refresh: vi.fn(),
    })

    try {
      renderOverview()
      expect(screen.queryByText("Due today")).not.toBeInTheDocument()
      vi.setSystemTime(new Date(2026, 11, 30, 0, 0, 1))
      fireEvent.focus(window)
      expect(screen.getByText("Due today")).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it("renders an overdue label on the first render before effects run", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 29, 9, 0))
    taskProvider.useTasks.mockReturnValue({
      tasks: [createTask({ dueDate: "2026-12-28", priority: "High" })],
      loading: false,
      error: null,
      migrationRequired: false,
      cacheWarning: null,
      refresh: vi.fn(),
    })

    try {
      const html = renderToString(
        <DashboardOverview navigate={vi.fn()} searchQuery="" setSearchQuery={vi.fn()} />,
      )
      expect(html).toContain("Overdue")
      expect(html).not.toContain("High priority")
    } finally {
      vi.useRealTimers()
    }
  })
})
