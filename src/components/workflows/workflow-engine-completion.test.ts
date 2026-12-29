import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const migration = readFileSync(
  resolve(process.cwd(), "supabase/review_migrations/202612290002_workflow_engine_completion.sql"),
  "utf8",
)

const automationMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/202612290001_workflow_automation_engine.sql"),
  "utf8",
)

describe("workflow engine completion migration contract", () => {
  it("locks parent executions before ordered action rows and blocks later actions", () => {
    expect(migration).toContain("earlier.action_index < queued.action_index")
    expect(migration).toContain("for update of r skip locked")
    expect(migration).toContain("order by a.action_index")
  })

  it("enforces owner/admin or assigned-approver decisions and rejects self-approval", () => {
    expect(migration).toContain("public.has_org_role(v_org, array['owner', 'admin'])")
    expect(migration).toContain("v_approval.assigned_approver_id <> v_actor")
    expect(migration).toContain("v_approval.requested_by = v_actor")
  })

  it("records immutable workflow versions on definition changes", () => {
    expect(migration).toContain("create trigger workflow_capture_definition_version")
    expect(migration).toContain("create trigger workflow_store_definition_version")
    expect(migration).toContain("create trigger workflow_versions_immutable")
    expect(migration).toContain("insert into public.workflow_versions")
  })

  it("creates server-side append-only workflow activity events", () => {
    expect(migration).toContain(
      "create or replace function public.append_workflow_activity_event()",
    )
    expect(migration).toContain("create trigger workflow_runs_activity_event")
    expect(migration).toContain("create trigger workflow_actions_activity_event")
    expect(migration).toContain("create trigger workflow_approvals_activity_event")
    expect(migration).toContain("lower(btrim(entity_type)) not in")
  })

  it("uses a durable effect ledger and fences side effects by lease", () => {
    expect(migration).toContain("create table if not exists public.workflow_action_effects")
    expect(migration).toContain("pg_advisory_xact_lock")
    expect(migration).toContain("assert_workflow_action_lease_v2")
    expect(migration).toContain("recover_expired_workflow_actions_v2")
  })

  it("does not grant browser roles direct writes to workflow action effects", () => {
    expect(migration).toMatch(
      /revoke all privileges on table public\.workflow_action_effects\s+from public, anon, authenticated, service_role;/,
    )
    expect(automationMigration).toMatch(
      /revoke insert, update, delete on table public\.workflow_runs\s+from authenticated;/,
    )
  })
})
