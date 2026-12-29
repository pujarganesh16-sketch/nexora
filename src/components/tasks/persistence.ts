import { createSecureId } from "@/lib/secure-id"
import { taskPriorities, taskStatuses } from "./types"
import type { Task, TaskActivity, TaskCustomer } from "./types"

export const TASK_STORAGE_KEY = "nexora.tasks.v1"
export const CUSTOMER_STORAGE_KEY = "nexora.customers.v1"

function isString(value: unknown): value is string {
  return typeof value === "string"
}
function isTaskCustomer(
  value: unknown,
): value is Record<string, unknown> & { id: string; name: string } {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return isString(item.id) && isString(item.name)
}

export function isTaskActivity(value: unknown): value is TaskActivity {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return (
    isString(item.id) &&
    isString(item.type) &&
    ["Created", "Edited", "Status changed"].includes(item.type) &&
    isString(item.detail) &&
    isString(item.createdAt)
  )
}

export function isTask(value: unknown): value is Task {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return (
    isString(item.id) &&
    isString(item.title) &&
    isString(item.description) &&
    taskPriorities.includes(item.priority as (typeof taskPriorities)[number]) &&
    taskStatuses.includes(item.status as (typeof taskStatuses)[number]) &&
    isString(item.assignee) &&
    isString(item.dueDate) &&
    isString(item.customerId) &&
    isString(item.createdAt) &&
    isString(item.updatedAt) &&
    Array.isArray(item.activity) &&
    item.activity.every(isTaskActivity)
  )
}

export function loadTasks(): Task[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(TASK_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isTask) : []
  } catch {
    return []
  }
}

export function saveTasks(tasks: Task[]): boolean {
  if (typeof window === "undefined") return false
  try {
    window.localStorage.setItem(TASK_STORAGE_KEY, JSON.stringify(tasks))
    return true
  } catch {
    return false
  }
}

export function loadTaskCustomers(): TaskCustomer[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(CUSTOMER_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isTaskCustomer).map((item) => ({
      id: item.id,
      name: item.name,
      company: isString(item.company) ? item.company : "",
    }))
  } catch {
    return []
  }
}

export function createId(prefix: string) {
  return createSecureId(prefix)
}
