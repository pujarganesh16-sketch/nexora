import type { Task, TaskActivity, TaskPriority, TaskStatus } from "@/components/tasks/types"

const closedStatuses = new Set<TaskStatus>(["Completed", "Cancelled"])
const priorityRank: Record<TaskPriority, number> = { Urgent: 4, High: 3, Medium: 2, Low: 1 }

export type DashboardTaskSummary = {
  total: number
  open: number
  overdue: number
  dueSoon: number
  completed: number
}

export type DashboardActivity = {
  id: string
  taskId: string
  taskTitle: string
  taskAssignee: string
  detail: string
  type: TaskActivity["type"]
  priority: TaskPriority
  createdAt: string
}

export function getDashboardDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

export function isValidDashboardDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00`)
  return !Number.isNaN(date.getTime()) && getDashboardDateKey(date) === value
}

export function getNextDashboardMidnight(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
}

export function getDashboardTaskReason(task: Task, today: string): string {
  if (!isValidDashboardDateKey(task.dueDate)) return `${task.priority} priority`
  if (task.dueDate < today) return `Overdue · ${task.dueDate}`
  if (task.dueDate === today) return "Due today"
  return `Due ${task.dueDate}`
}

export function summarizeDashboardTasks(tasks: Task[], now = new Date()): DashboardTaskSummary {
  const today = getDashboardDateKey(now)
  const nextSevenDays = new Date(now)
  nextSevenDays.setHours(0, 0, 0, 0)
  nextSevenDays.setDate(nextSevenDays.getDate() + 7)
  const lastDayInRange = getDashboardDateKey(nextSevenDays)
  const openTasks = tasks.filter((task) => !closedStatuses.has(task.status))

  return {
    total: tasks.length,
    open: openTasks.length,
    overdue: openTasks.filter(
      (task) => isValidDashboardDateKey(task.dueDate) && task.dueDate < today,
    ).length,
    dueSoon: openTasks.filter(
      (task) =>
        isValidDashboardDateKey(task.dueDate) &&
        task.dueDate >= today &&
        task.dueDate <= lastDayInRange,
    ).length,
    completed: tasks.filter((task) => task.status === "Completed").length,
  }
}

export type DashboardActionSelection = { tasks: Task[]; total: number }

export function selectDashboardActionTasks(
  tasks: Task[],
  now = new Date(),
  query = "",
  limit = 5,
): DashboardActionSelection {
  const today = getDashboardDateKey(now)
  const nextSevenDays = new Date(now)
  nextSevenDays.setHours(0, 0, 0, 0)
  nextSevenDays.setDate(nextSevenDays.getDate() + 7)
  const lastDayInRange = getDashboardDateKey(nextSevenDays)
  const normalizedQuery = query.trim().toLocaleLowerCase()

  const matchingTasks = tasks
    .filter((task) => {
      if (closedStatuses.has(task.status)) return false
      const validDueDate = isValidDashboardDateKey(task.dueDate)
      const overdue = validDueDate && task.dueDate < today
      const dueSoon = validDueDate && task.dueDate <= lastDayInRange
      const needsAttention =
        overdue || dueSoon || task.priority === "Urgent" || task.priority === "High"
      const matchesQuery =
        !normalizedQuery ||
        `${task.title} ${task.description} ${task.assignee} ${task.priority} ${task.status}`
          .toLocaleLowerCase()
          .includes(normalizedQuery)
      return needsAttention && matchesQuery
    })
    .sort((left, right) => {
      const leftOverdue = isValidDashboardDateKey(left.dueDate) && left.dueDate < today
      const rightOverdue = isValidDashboardDateKey(right.dueDate) && right.dueDate < today
      if (leftOverdue !== rightOverdue) return leftOverdue ? -1 : 1
      const priorityDifference = priorityRank[right.priority] - priorityRank[left.priority]
      if (priorityDifference !== 0) return priorityDifference

      const leftDueDate = isValidDashboardDateKey(left.dueDate) ? left.dueDate : null
      const rightDueDate = isValidDashboardDateKey(right.dueDate) ? right.dueDate : null
      if (leftDueDate === null && rightDueDate !== null) return 1
      if (leftDueDate !== null && rightDueDate === null) return -1
      if (leftDueDate !== null && rightDueDate !== null && leftDueDate !== rightDueDate) {
        return leftDueDate.localeCompare(rightDueDate)
      }

      const leftUpdatedAt = timestampValue(left.updatedAt)
      const rightUpdatedAt = timestampValue(right.updatedAt)
      if (leftUpdatedAt === null && rightUpdatedAt !== null) return 1
      if (leftUpdatedAt !== null && rightUpdatedAt === null) return -1
      if (leftUpdatedAt !== null && rightUpdatedAt !== null && leftUpdatedAt !== rightUpdatedAt) {
        return rightUpdatedAt - leftUpdatedAt
      }
      return left.id.localeCompare(right.id)
    })

  return { tasks: matchingTasks.slice(0, Math.max(0, limit)), total: matchingTasks.length }
}

function timestampValue(value: string): number | null {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function getDashboardActivity(tasks: Task[], query = "", limit = 6): DashboardActivity[] {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  return tasks
    .flatMap((task) =>
      task.activity.map((activity) => ({
        id: `${task.id}:${activity.id}`,
        taskId: task.id,
        taskTitle: task.title,
        taskAssignee: task.assignee,
        detail: activity.detail,
        type: activity.type,
        priority: task.priority,
        createdAt: activity.createdAt,
      })),
    )
    .filter((activity) =>
      normalizedQuery
        ? `${activity.taskTitle} ${activity.taskAssignee} ${activity.detail} ${activity.type} ${activity.priority}`
            .toLocaleLowerCase()
            .includes(normalizedQuery)
        : true,
    )
    .sort((left, right) => {
      const leftTime = timestampValue(left.createdAt)
      const rightTime = timestampValue(right.createdAt)
      if (leftTime === null && rightTime !== null) return 1
      if (leftTime !== null && rightTime === null) return -1
      if (leftTime !== null && rightTime !== null && leftTime !== rightTime) {
        return rightTime - leftTime
      }
      return left.id.localeCompare(right.id)
    })
    .slice(0, Math.max(0, limit))
}
