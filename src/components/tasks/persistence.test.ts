import { beforeEach, describe, expect, it } from "vitest"
import { isTask, loadTasks, saveTasks, TASK_STORAGE_KEY } from "./persistence"
import type { Task } from "./types"

const task: Task = {
  id: "task-1",
  title: "Prepare report",
  description: "Monthly operations report",
  priority: "High",
  status: "In Progress",
  assignee: "Alex",
  dueDate: "2026-12-31",
  customerId: "",
  createdAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
  activity: [
    {
      id: "activity-1",
      type: "Created",
      detail: "Task created",
      createdAt: "2026-12-25T00:00:00.000Z",
    },
  ],
}

describe("task persistence", () => {
  beforeEach(() => window.localStorage.clear())

  it("validates task records", () => {
    expect(isTask(task)).toBe(true)
    expect(isTask({ ...task, priority: "Critical" })).toBe(false)
  })

  it("saves and loads valid task records", () => {
    expect(saveTasks([task])).toBe(true)
    expect(loadTasks()).toEqual([task])
  })

  it("handles malformed storage safely", () => {
    window.localStorage.setItem(TASK_STORAGE_KEY, "{malformed")
    expect(loadTasks()).toEqual([])
  })
})
