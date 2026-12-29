export const triggers = [
  "Task created",
  "Task status changed",
  "Task overdue",
  "Invoice created",
  "Invoice status changed",
] as const

export type Trigger = (typeof triggers)[number]

export type Condition = {
  id: string
  field:
    | "taskPriority"
    | "taskStatus"
    | "taskAssignee"
    | "invoiceStatus"
    | "invoiceAmount"
    | "customerAssociation"
  operator: "is" | "isNot" | "greaterThan" | "lessThan" | "contains"
  value: string
}

export type Action =
  | { id: string; type: "Create task"; title: string; assignee: string; priority: string }
  | { id: string; type: "Update task status"; status: string }
  | { id: string; type: "Create in-app notification"; title: string; message: string }
  | { id: string; type: "Record workflow execution" }

export type Workflow = {
  id: string
  name: string
  description: string
  enabled: boolean
  trigger: Trigger
  conditionLogic: "AND" | "OR"
  conditions: Condition[]
  actions: Action[]
  createdAt: string
  updatedAt: string
  version: number
}

export type WorkflowExecution = {
  id: string
  workflowId: string
  workflowName: string
  status: "Success" | "Failure"
  startedAt: string
  detail: string
  eventKey: string
}

export type WorkflowEvent = {
  key: string
  trigger: Trigger
  data: Record<string, unknown>
}
