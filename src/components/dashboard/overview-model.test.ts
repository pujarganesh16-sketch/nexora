import { describe, expect, it } from "vitest"

import type { Task } from "@/components/tasks/types"
import {
  getDashboardDateKey,
  getDashboardTaskReason,
  getNextDashboardMidnight,
  getDashboardActivity,
  selectDashboardActionTasks,
  summarizeDashboardTasks,
} from "./overview-model"

function createTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Prepare monthly report",
    description: "Collect the numbers for review.",
    priority: "Medium",
    status: "To Do",
    assignee: "Operations",
    dueDate: "",
    customerId: "",
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
    activity: [
      {
        id: "activity-1",
        type: "Created",
        detail: "Task created",
        createdAt: "2026-12-20T10:00:00.000Z",
      },
    ],
    ...overrides,
  }
}

describe("dashboard task overview model", () => {
  it("derives counts from task status and due dates", () => {
    const tasks = [
      createTask({ id: "overdue", dueDate: "2026-12-28", status: "In Progress" }),
      createTask({ id: "today", dueDate: "2026-12-29" }),
      createTask({ id: "soon", dueDate: "2027-01-05" }),
      createTask({ id: "later", dueDate: "2027-01-06" }),
      createTask({ id: "complete", dueDate: "2026-12-01", status: "Completed" }),
      createTask({ id: "cancelled", status: "Cancelled" }),
    ]

    expect(summarizeDashboardTasks(tasks, new Date(2026, 11, 29, 12))).toEqual({
      total: 6,
      open: 4,
      overdue: 1,
      dueSoon: 2,
      completed: 1,
    })
  })

  it("prioritizes overdue work and excludes closed tasks", () => {
    const tasks = [
      createTask({ id: "normal", title: "Normal", priority: "Medium" }),
      createTask({ id: "high", title: "High", priority: "High" }),
      createTask({ id: "overdue", title: "Overdue", dueDate: "2026-12-28" }),
      createTask({ id: "completed", status: "Completed", priority: "Urgent" }),
    ]

    expect(
      selectDashboardActionTasks(tasks, new Date(2026, 11, 29, 12)).tasks.map((task) => task.id),
    ).toEqual(["overdue", "high"])
  })

  it("returns real recent activity in reverse chronological order and filters it", () => {
    const tasks = [
      createTask({
        id: "old",
        title: "Onboarding checklist",
        activity: [
          {
            id: "activity-old",
            type: "Created",
            detail: "Task created",
            createdAt: "2026-12-20T10:00:00.000Z",
          },
        ],
      }),
      createTask({
        id: "new",
        title: "Close urgent issue",
        activity: [
          {
            id: "activity-new",
            type: "Status changed",
            detail: "Status changed to In Review",
            createdAt: "2026-12-29T10:00:00.000Z",
          },
        ],
      }),
    ]

    expect(getDashboardActivity(tasks).map((activity) => activity.taskId)).toEqual(["new", "old"])
    expect(getDashboardActivity(tasks, "urgent").map((activity) => activity.taskTitle)).toEqual([
      "Close urgent issue",
    ])
    expect(getDashboardActivity(tasks, "operations").map((activity) => activity.taskTitle)).toEqual(
      ["Close urgent issue", "Onboarding checklist"],
    )
  })

  it("validates malformed due dates and handles the local calendar rollover", () => {
    const today = getDashboardDateKey(new Date(2026, 11, 31, 23, 59))
    const tomorrow = getDashboardDateKey(getNextDashboardMidnight(new Date(2026, 11, 31, 23, 59)))
    expect(today).toBe("2026-12-31")
    expect(tomorrow).toBe("2027-01-01")
    expect(getDashboardTaskReason(createTask({ dueDate: "2026-02-30" }), today)).toBe(
      "Medium priority",
    )
    expect(getDashboardTaskReason(createTask({ dueDate: "2026-12-30" }), today)).toBe(
      "Overdue · 2026-12-30",
    )
  })

  it("filters before applying the five item queue limit", () => {
    const tasks = Array.from({ length: 6 }, (_, index) =>
      createTask({
        id: `task-${index + 1}`,
        title: index === 5 ? "Needle sixth item" : `Other urgent ${index + 1}`,
        priority: "Urgent",
      }),
    )
    const result = selectDashboardActionTasks(tasks, new Date(2026, 11, 29), "needle")
    expect(result.total).toBe(1)
    expect(result.tasks.map((task) => task.title)).toEqual(["Needle sixth item"])
  })

  it("sorts valid due dates first, then parsed update instants, with stable invalid-date ties", () => {
    const tasks = [
      createTask({
        id: "invalid-time-z",
        priority: "High",
        dueDate: "2026-02-30",
        updatedAt: "not-a-time",
      }),
      createTask({
        id: "due-late",
        priority: "High",
        dueDate: "2026-12-31",
        updatedAt: "2026-12-29T18:00:00Z",
      }),
      createTask({
        id: "equal-z",
        priority: "High",
        dueDate: "",
        updatedAt: "2026-12-29T12:00:00Z",
      }),
      createTask({
        id: "invalid-date-offset",
        priority: "High",
        dueDate: "2026-02-30",
        updatedAt: "2026-12-29T14:00:00+02:00",
      }),
      createTask({
        id: "due-early",
        priority: "High",
        dueDate: "2026-12-30",
        updatedAt: "2026-12-29T08:00:00Z",
      }),
      createTask({
        id: "equal-a",
        priority: "High",
        dueDate: "",
        updatedAt: "2026-12-29T14:00:00+02:00",
      }),
      createTask({
        id: "invalid-time-a",
        priority: "High",
        dueDate: "",
        updatedAt: "also-not-a-time",
      }),
      createTask({
        id: "undated-newest",
        priority: "High",
        dueDate: "",
        updatedAt: "2026-12-29T13:00:00Z",
      }),
    ]

    expect(
      selectDashboardActionTasks(tasks, new Date(2026, 11, 29), "", 10).tasks.map(
        (task) => task.id,
      ),
    ).toEqual([
      "due-early",
      "due-late",
      "undated-newest",
      "equal-a",
      "equal-z",
      "invalid-date-offset",
      "invalid-time-a",
      "invalid-time-z",
    ])
  })

  it("orders activity by parsed instants, puts invalid times last, and breaks ties by ID", () => {
    const tasks = [
      createTask({
        id: "z-task",
        activity: [
          {
            id: "same",
            type: "Edited",
            detail: "same instant Z",
            createdAt: "2026-12-29T12:00:00Z",
          },
          { id: "invalid", type: "Created", detail: "invalid time", createdAt: "bad-time" },
        ],
      }),
      createTask({
        id: "a-task",
        activity: [
          {
            id: "same",
            type: "Created",
            detail: "same instant offset",
            createdAt: "2026-12-29T14:00:00+02:00",
          },
        ],
      }),
    ]
    expect(getDashboardActivity(tasks).map((activity) => activity.id)).toEqual([
      "a-task:same",
      "z-task:same",
      "z-task:invalid",
    ])
  })
})
