export const taskPriorities = ["Low", "Medium", "High", "Urgent"] as const
export const taskStatuses = [
  "To Do",
  "In Progress",
  "In Review",
  "Blocked",
  "Completed",
  "Cancelled",
] as const

export type TaskPriority = (typeof taskPriorities)[number]
export type TaskStatus = (typeof taskStatuses)[number]

export type TaskActivity = {
  id: string
  type: "Created" | "Edited" | "Status changed"
  detail: string
  createdAt: string
}

export type Task = {
  id: string
  title: string
  description: string
  priority: TaskPriority
  status: TaskStatus
  assignee: string
  dueDate: string
  customerId: string
  createdAt: string
  updatedAt: string
  activity: TaskActivity[]
}

export type TaskCustomer = {
  id: string
  name: string
  company: string
}
