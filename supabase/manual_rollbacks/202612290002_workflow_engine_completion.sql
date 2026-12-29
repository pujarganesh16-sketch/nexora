-- Nexora Workflow Engine Completion: NON-DESTRUCTIVE MANUAL ROLLBACK
--
-- Run only after stopping/unscheduling nexora-workflow-worker and draining all
-- active runs/actions. This reverts the 202612290002 RPC/trigger behavior while
-- deliberately retaining additive data (workflow versions, notifications,
-- effect ledger, deleted_at and assigned_approver_id) to avoid data loss.
-- It does not roll back 202612290001 and does not drop the underlying queue
-- tables. Review the associated README before use.

begin;

do $$
begin
  if exists (
    select 1 from public.workflow_runs
    where status in ('queued', 'running', 'awaiting_approval')
  ) then
    raise exception 'Rollback blocked: drain or explicitly reconcile queued/running/awaiting_approval workflow runs first.';
  end if;

  if exists (
    select 1 from public.workflow_execution_actions
    where status in ('queued', 'running', 'awaiting_approval')
  ) then
    raise exception 'Rollback blocked: drain or explicitly reconcile queued/running/awaiting_approval workflow actions first.';
  end if;
end;
$$;

-- Remove trigger wiring first.
drop trigger if exists workflow_capture_definition_version on public.workflows;
drop trigger if exists workflow_store_definition_version on public.workflows;
drop trigger if exists workflow_versions_immutable on public.workflow_versions;
drop trigger if exists workflows_prevent_physical_delete on public.workflows;
drop trigger if exists workflows_guard_archive_transition on public.workflows;
drop trigger if exists workflows_activity_event on public.workflows;
drop trigger if exists workflow_runs_activity_event on public.workflow_runs;
drop trigger if exists workflow_actions_activity_event on public.workflow_execution_actions;
drop trigger if exists workflow_approvals_activity_event on public.workflow_approvals;

-- Remove v2 APIs. The backing v1 queue/schema from 202612290001 remains.
drop function if exists public.archive_workflow_v2(uuid, uuid);
drop function if exists public.assign_workflow_approval_v2(uuid, uuid);
drop function if exists public.decide_workflow_approval_v2(uuid, text, text);
drop function if exists public.start_workflow_execution_v2(uuid, uuid, jsonb, text);
drop function if exists public.expire_workflow_approvals_v2();
drop function if exists public.claim_next_workflow_action_v2(integer);
drop function if exists public.renew_workflow_action_lease_v2(uuid, uuid, uuid, uuid, integer);
drop function if exists public.complete_workflow_action_v2(uuid, uuid, uuid, uuid, jsonb);
drop function if exists public.fail_workflow_action_v2(uuid, uuid, uuid, uuid, text, boolean);
drop function if exists public.recover_expired_workflow_actions_v2();
drop function if exists public.assert_workflow_action_lease_v2(uuid, uuid, uuid, uuid);
drop function if exists public.workflow_create_task_v2(uuid, uuid, uuid, uuid, text, text, text, text, text);
drop function if exists public.workflow_update_task_status_v2(uuid, uuid, uuid, uuid, text, uuid, text);
drop function if exists public.workflow_create_notification_v2(uuid, uuid, uuid, uuid, text, text, text);
drop function if exists public.workflow_record_execution_v2(uuid, uuid, uuid, uuid, text, text);

-- Remove trigger function implementations.
drop function if exists public.capture_workflow_definition_version();
drop function if exists public.store_workflow_definition_version();
drop function if exists public.reject_workflow_version_mutation();
drop function if exists public.prevent_workflow_physical_delete();
drop function if exists public.guard_workflow_archive_transition();
drop function if exists public.append_workflow_activity_event();

-- Restore the original 202612290001 recovery implementation. The worker
-- schedule must be stopped before this rollback; this function recovers only
-- run-level leases, matching the original forward migration.
create or replace function public.recover_expired_workflow_leases()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.workflow_runs
  set status = case
        when attempt_count < max_attempts then 'queued'
        else 'failed'
      end,
      failure_reason = case
        when attempt_count >= max_attempts then 'Execution lease expired after bounded retries.'
        else failure_reason
      end,
      next_retry_at = case
        when attempt_count < max_attempts then now() + least(interval '1 hour', interval '30 seconds' * power(2, attempt_count))
        else null
      end,
      lease_token = null,
      lease_expires_at = null,
      available_at = now()
  where status = 'running'
    and lease_expires_at is not null
    and lease_expires_at <= now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Restore the authenticated v1 start/approval RPC access from 202612290001.
grant execute on function public.start_workflow_execution(uuid, uuid, jsonb, text) to authenticated;
grant execute on function public.decide_workflow_approval(uuid, text, text) to authenticated;

-- Restore the original append-only activity insert policy. Workflow v2 trigger
-- functions have been removed, so legacy application events resume normally.
drop policy if exists activity_events_insert_member_own_actor on public.activity_events;
create policy activity_events_insert_member_own_actor
  on public.activity_events
  for insert to authenticated
  with check (
    public.is_org_member(organization_id)
    and actor_id = (select auth.uid())
  );

commit;
