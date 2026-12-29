import { z } from "zod"
import { matchesWorkflow } from "@/components/workflows/engine"
import { getSupabaseClient } from "./client"
import { triggers } from "@/components/workflows/types"
import type { Trigger, Workflow, WorkflowEvent } from "@/components/workflows/types"

export type WorkflowExecutionStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "pending"
  | "success"
  | "failure"

export type WorkflowExecutionRecord = {
  id: string
  organization_id: string
  workflow_id: string | null
  status: WorkflowExecutionStatus
  trigger_event: Record<string, unknown>
  result: Record<string, unknown>
  error_message: string | null
  failure_reason: string | null
  started_at: string
  completed_at: string | null
  created_at: string
  idempotency_key: string | null
  attempt_count: number
  max_attempts: number
}

export type WorkflowActionRecord = {
  id: string
  organization_id: string
  execution_id: string
  action_index: number
  action_type: string
  input: Record<string, unknown>
  status: string
  attempt_count: number
  failure_reason: string | null
  created_at: string
  updated_at: string
}

export type WorkflowApprovalRecord = {
  id: string
  organization_id: string
  execution_id: string
  action_id: string
  requested_by: string | null
  approver_id: string | null
  assigned_approver_id: string | null
  decision: "approved" | "rejected" | null
  reason: string | null
  requested_at: string
  decided_at: string | null
  expires_at: string | null
}

export type WorkflowNotificationRecord = {
  id: string
  organization_id: string
  execution_id: string
  action_id: string
  title: string
  message: string
  created_at: string
  read_at: string | null
}

export type OrganizationApprover = {
  user_id: string
  role: "owner" | "admin" | "member"
  display_name: string | null
}

type WorkflowDefinitionRow = {
  id: string
  organization_id: string
  name: string
  description: string | null
  enabled: boolean
  trigger_type: string
  conditions: unknown
  actions: unknown
  definition: Record<string, unknown> | null
  version: number
  created_at: string
  updated_at: string
}

const triggerEventSchema = z.record(z.string(), z.unknown())
const idempotencySchema = z.string().trim().min(1).max(200).nullable().optional()

export async function startWorkflowExecution(
  organizationId: string,
  workflowId: string,
  triggerEvent: Record<string, unknown>,
  idempotencyKey?: string | null,
): Promise<string> {
  const event = triggerEventSchema.parse(triggerEvent)
  const key = idempotencySchema.parse(idempotencyKey)
  if (!key) throw new Error("A stable workflow idempotency key is required.")
  if (typeof event.key !== "string" || event.key.trim() === "") {
    throw new Error("Workflow event requires a stable event key.")
  }
  const { data, error } = await getSupabaseClient().rpc("start_workflow_execution_v2", {
    p_organization_id: organizationId,
    p_workflow_id: workflowId,
    p_trigger_event: event,
    p_idempotency_key: key,
  })
  if (error) throw error
  if (typeof data !== "string") throw new Error("Workflow execution could not be started.")
  return data
}

function workflowFromRow(row: WorkflowDefinitionRow): Workflow {
  const trigger = row.trigger_type as Trigger
  if (!triggers.includes(trigger))
    throw new Error(`Unsupported workflow trigger: ${row.trigger_type}`)
  const definition = row.definition ?? {}
  const logic = definition.conditionLogic === "OR" ? "OR" : "AND"
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    enabled: row.enabled,
    trigger,
    conditionLogic: logic,
    conditions: Array.isArray(row.conditions) ? (row.conditions as Workflow["conditions"]) : [],
    actions: Array.isArray(row.actions) ? (row.actions as Workflow["actions"]) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  }
}

export async function listWorkflowDefinitions(organizationId: string): Promise<Workflow[]> {
  const { data, error } = await getSupabaseClient()
    .from("workflows")
    .select(
      "id,organization_id,name,description,enabled,trigger_type,conditions,actions,definition,version,created_at,updated_at",
    )
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .order("updated_at", { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as WorkflowDefinitionRow[]).map(workflowFromRow)
}

export async function saveWorkflowDefinition(
  organizationId: string,
  workflow: Omit<Workflow, "version">,
): Promise<Workflow> {
  const payload = {
    organization_id: organizationId,
    name: workflow.name.trim(),
    description: workflow.description.trim() || null,
    enabled: workflow.enabled,
    trigger_type: workflow.trigger,
    trigger_config: {},
    conditions: workflow.conditions,
    actions: workflow.actions,
    definition: { conditionLogic: workflow.conditionLogic },
  }
  const client = getSupabaseClient()
  const isRemoteId =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workflow.id)
  const query = isRemoteId
    ? client
        .from("workflows")
        .update(payload)
        .eq("organization_id", organizationId)
        .eq("id", workflow.id)
    : client.from("workflows").insert(payload)
  const { data, error } = await query
    .select(
      "id,organization_id,name,description,enabled,trigger_type,conditions,actions,definition,version,created_at,updated_at",
    )
    .single()
  if (error) throw error
  return workflowFromRow(data as unknown as WorkflowDefinitionRow)
}

export async function archiveWorkflowDefinition(
  organizationId: string,
  workflowId: string,
): Promise<void> {
  const { error } = await getSupabaseClient().rpc("archive_workflow_v2", {
    p_organization_id: organizationId,
    p_workflow_id: workflowId,
  })
  if (error) throw error
}

export async function listOrganizationApprovers(
  organizationId: string,
): Promise<OrganizationApprover[]> {
  const { data, error } = await getSupabaseClient()
    .from("organization_members")
    .select("user_id,role")
    .eq("organization_id", organizationId)
    .order("role", { ascending: true })
  if (error) throw error
  const members = (data ?? []) as unknown as Array<{
    user_id: string
    role: OrganizationApprover["role"]
  }>
  if (members.length === 0) return []

  const { data: profiles, error: profileError } = await getSupabaseClient()
    .from("profiles")
    .select("id,display_name")
    .in(
      "id",
      members.map((member) => member.user_id),
    )
  if (profileError) throw profileError
  const names = new Map(
    ((profiles ?? []) as unknown as Array<{ id: string; display_name: string | null }>).map(
      (profile) => [profile.id, profile.display_name],
    ),
  )
  return members.map((member) => ({
    user_id: member.user_id,
    role: member.role,
    display_name: names.get(member.user_id) ?? null,
  }))
}

export async function assignWorkflowApproval(
  approvalId: string,
  assignedApproverId: string | null,
): Promise<void> {
  const { error } = await getSupabaseClient().rpc("assign_workflow_approval_v2", {
    p_approval_id: approvalId,
    p_assigned_approver_id: assignedApproverId,
  })
  if (error) throw error
}

export async function listWorkflowNotifications(
  organizationId: string,
): Promise<WorkflowNotificationRecord[]> {
  const { data, error } = await getSupabaseClient()
    .from("workflow_notifications")
    .select("id,organization_id,execution_id,action_id,title,message,created_at,read_at")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(50)
  if (error) throw error
  return (data ?? []) as unknown as WorkflowNotificationRecord[]
}

export async function dispatchWorkflowEventToCloud(
  organizationId: string,
  event: WorkflowEvent,
): Promise<void> {
  const workflows = await listWorkflowDefinitions(organizationId)
  const matching = workflows.filter(
    (workflow) => workflow.enabled && workflow.trigger === event.trigger,
  )
  await Promise.all(
    matching
      .filter((workflow) => matchesWorkflow(workflow, event))
      .map((workflow) =>
        startWorkflowExecution(organizationId, workflow.id, event, `${workflow.id}:${event.key}`),
      ),
  )
}

export async function listWorkflowExecutions(
  organizationId: string,
): Promise<WorkflowExecutionRecord[]> {
  const { data, error } = await getSupabaseClient()
    .from("workflow_runs")
    .select(
      "id,organization_id,workflow_id,status,trigger_event,result,error_message,failure_reason,started_at,completed_at,created_at,idempotency_key,attempt_count,max_attempts",
    )
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(100)
  if (error) throw error
  return (data ?? []) as unknown as WorkflowExecutionRecord[]
}

export async function listWorkflowActions(
  organizationId: string,
  executionId: string,
): Promise<WorkflowActionRecord[]> {
  const { data, error } = await getSupabaseClient()
    .from("workflow_execution_actions")
    .select(
      "id,organization_id,execution_id,action_index,action_type,input,status,attempt_count,failure_reason,created_at,updated_at",
    )
    .eq("organization_id", organizationId)
    .eq("execution_id", executionId)
    .order("action_index", { ascending: true })
  if (error) throw error
  return (data ?? []) as unknown as WorkflowActionRecord[]
}

export async function listPendingWorkflowApprovals(
  organizationId: string,
): Promise<WorkflowApprovalRecord[]> {
  const { data, error } = await getSupabaseClient()
    .from("workflow_approvals")
    .select(
      "id,organization_id,execution_id,action_id,requested_by,approver_id,assigned_approver_id,decision,reason,requested_at,decided_at,expires_at",
    )
    .eq("organization_id", organizationId)
    .is("decision", null)
    .order("requested_at", { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as WorkflowApprovalRecord[]
}

export async function decideWorkflowApproval(
  approvalId: string,
  decision: "approved" | "rejected",
  reason?: string,
): Promise<void> {
  const { error } = await getSupabaseClient().rpc("decide_workflow_approval_v2", {
    p_approval_id: approvalId,
    p_decision: decision,
    p_reason: reason?.trim() || null,
  })
  if (error) throw error
}
