import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("workflow automation migration structure", () => {
  const migration = readFileSync(
    resolve(process.cwd(), "supabase/migrations/202612290001_workflow_automation_engine.sql"),
    "utf8",
  )

  it("defines composite targets before dependent foreign keys", () => {
    expect(migration).toContain("workflow_runs_org_id_unique")
    expect(migration).toContain("workflow_execution_actions_org_id_unique")
    expect(migration.indexOf("workflow_runs_org_id_unique")).toBeLessThan(
      migration.indexOf("workflow_approvals_execution_same_org_fk"),
    )
  })

  it("removes direct authenticated workflow_runs writes", () => {
    expect(migration).toMatch(
      /revoke insert, update, delete on table public\.workflow_runs\s+from authenticated;/,
    )
  })

  it("contains bounded service-role worker RPCs", () => {
    expect(migration).toContain("claim_next_workflow_action")
    expect(migration).toContain("renew_workflow_action_lease")
    expect(migration).toContain("complete_workflow_action")
    expect(migration).toContain("fail_workflow_action")
  })

  it("does not trust client sensitive flags for approval policy", () => {
    expect(migration).not.toMatch(/sensitive.*require_approval|require_approval.*sensitive/s)
  })
})
