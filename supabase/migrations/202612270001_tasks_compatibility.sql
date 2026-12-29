-- Nexora Tasks compatibility migration
-- Preserves the existing Tasks schema and records.
-- Adds support for the current Tasks interface.

begin;

-- Preserve free-text assignee names separately from authenticated user IDs.
alter table public.tasks
  add column if not exists assignee_name text;

-- Expand the status constraint to support the existing In Review status.
alter table public.tasks
  drop constraint if exists tasks_status_check;

alter table public.tasks
  add constraint tasks_status_check
  check (
    status in (
      'todo',
      'in_progress',
      'in_review',
      'blocked',
      'done',
      'cancelled'
    )
  );

commit;
