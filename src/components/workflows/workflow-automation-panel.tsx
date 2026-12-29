import { useCallback, useEffect, useState } from "react"
import { Check, X } from "lucide-react"
import { toast } from "sonner"

import { useOptionalNexoraOrganization } from "@/components/auth/backend-shell"
import { backendConfigured } from "@/lib/backend/client"
import {
  assignWorkflowApproval,
  decideWorkflowApproval,
  listOrganizationApprovers,
  listPendingWorkflowApprovals,
  listWorkflowExecutions,
  type WorkflowApprovalRecord,
  type WorkflowExecutionRecord,
  type OrganizationApprover,
} from "@/lib/backend/workflowAutomation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export function WorkflowAutomationPanel() {
  const membership = useOptionalNexoraOrganization()?.activeMembership ?? null
  const organization = membership?.organization_id ?? null
  const canAssignApprovers = membership?.role === "owner" || membership?.role === "admin"
  const [executions, setExecutions] = useState<WorkflowExecutionRecord[]>([])
  const [approvals, setApprovals] = useState<WorkflowApprovalRecord[]>([])
  const [approvers, setApprovers] = useState<OrganizationApprover[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const refresh = useCallback(async () => {
    if (!backendConfigured || !organization) return
    try {
      setError("")
      const [nextExecutions, nextApprovals, nextApprovers] = await Promise.all([
        listWorkflowExecutions(organization),
        listPendingWorkflowApprovals(organization),
        canAssignApprovers ? listOrganizationApprovers(organization) : Promise.resolve([]),
      ])
      setExecutions(nextExecutions)
      setApprovals(nextApprovals)
      setApprovers(nextApprovers)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load workflow automation.")
    } finally {
      setLoading(false)
    }
  }, [organization, canAssignApprovers])

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void refresh()
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [refresh])

  async function decide(approval: WorkflowApprovalRecord, decision: "approved" | "rejected") {
    try {
      await decideWorkflowApproval(approval.id, decision)
      toast.success(decision === "approved" ? "Approval recorded." : "Request rejected.")
      await refresh()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Unable to record approval.")
    }
  }

  async function assign(approval: WorkflowApprovalRecord, userId: string) {
    try {
      await assignWorkflowApproval(approval.id, userId || null)
      toast.success(userId ? "Approver assigned." : "Approver assignment cleared.")
      await refresh()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Unable to assign approver.")
    }
  }

  if (!backendConfigured || !organization) {
    return null
  }

  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Supabase workflow automation</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading && <p className="text-sm text-muted-foreground">Loading automation data...</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <section>
          <h3 className="mb-2 font-medium">Pending approvals</h3>
          {approvals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pending approvals.</p>
          ) : (
            <div className="space-y-2">
              {approvals.map((approval) => (
                <div
                  key={approval.id}
                  className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="text-sm">
                    <p className="font-medium">Execution {approval.execution_id}</p>
                    <p className="text-muted-foreground">Action {approval.action_id}</p>
                    <p className="text-muted-foreground">
                      Assigned to: {approval.assigned_approver_id ?? "Any eligible approver"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canAssignApprovers && (
                      <select
                        aria-label={`Assign approver for request ${approval.id}`}
                        value={approval.assigned_approver_id ?? ""}
                        onChange={(event) => void assign(approval, event.target.value)}
                        className="h-9 max-w-64 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="">Any eligible approver</option>
                        {approvers
                          .filter((approver) => approver.user_id !== approval.requested_by)
                          .map((approver) => (
                            <option key={approver.user_id} value={approver.user_id}>
                              {approver.display_name || approver.user_id} ({approver.role})
                            </option>
                          ))}
                      </select>
                    )}
                    <Button size="sm" onClick={() => void decide(approval, "approved")}>
                      <Check size={14} /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void decide(approval, "rejected")}
                    >
                      <X size={14} /> Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-2 font-medium">Recent executions</h3>
          {executions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No remote executions.</p>
          ) : (
            <div className="space-y-2">
              {executions.map((execution) => (
                <div key={execution.id} className="rounded-md border p-3 text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="font-medium">{execution.status}</span>
                    <span className="text-muted-foreground">{execution.created_at}</span>
                  </div>
                  {execution.failure_reason && (
                    <p className="mt-1 text-destructive">{execution.failure_reason}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  )
}
