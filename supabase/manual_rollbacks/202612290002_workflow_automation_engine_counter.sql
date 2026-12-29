-- MANUAL ONLY: rollback for 202612290001_workflow_automation_engine.sql.
-- Review in a disposable database. It intentionally is not under supabase/migrations.

begin;

drop function if exists public.claim_next_workflow_action(integer);
drop function if exists public.renew_workflow_action_lease(uuid, uuid, uuid, uuid, integer);
drop function if exists public.complete_workflow_action(uuid, uuid, uuid, uuid, jsonb);
drop function if exists public.fail_workflow_action(uuid, uuid, uuid, uuid, text, boolean);
drop function if exists public.claim_next_workflow_execution(integer);
drop function if exists public.recover_expired_workflow_leases();
drop function if exists public.start_workflow_execution(uuid, uuid, jsonb, text);
drop function if exists public.decide_workflow_approval(uuid, text, text);
drop function if exists public.workflow_create_task(uuid, text, text, text, text, text, text);
drop function if exists public.workflow_update_task_status(uuid, uuid, text);

drop table if exists public.workflow_approvals;
drop table if exists public.workflow_execution_actions;
drop table if exists public.workflow_versions;

drop index if exists public.tasks_org_workflow_idempotency_uidx;
alter table public.tasks
  drop column if exists workflow_idempotency_key;

alter table public.workflow_runs
  drop constraint if exists workflow_runs_status_v2_check;

update public.workflow_runs
set status = case status
  when 'queued' then 'pending'
  when 'awaiting_approval' then 'pending'
  when 'succeeded' then 'success'
  when 'failed' then 'failure'
  else status
end;

alter table public.workflow_runs
  add constraint workflow_runs_status_check
  check (status in ('pending', 'running', 'success', 'failure', 'cancelled'));

alter table public.workflow_runs
  drop constraint if exists workflow_runs_org_id_unique,
  drop constraint if exists workflow_runs_org_idempotency_key_check;

drop index if exists public.workflow_runs_org_idempotency_uidx;
drop index if exists public.workflow_runs_claim_idx;
drop index if exists public.workflow_runs_org_status_idx;

alter table public.workflow_runs
  drop column if exists workflow_version,
  drop column if exists idempotency_key,
  drop column if exists attempt_count,
  drop column if exists max_attempts,
  drop column if exists available_at,
  drop column if exists lease_token,
  drop column if exists lease_expires_at,
  drop column if exists next_retry_at,
  drop column if exists failure_reason,
  drop column if exists initiated_by,
  drop column if exists updated_at;

alter table public.workflows
  drop column if exists version,
  drop column if exists definition;

grant select, insert, update, delete on table public.workflow_runs to authenticated;

commit;
