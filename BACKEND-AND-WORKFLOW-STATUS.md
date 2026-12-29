# Nexora — Backend, Documents, and Workflow Status

This document records previously supplied source and agent-review evidence. Verify against the current repository and hosted environment. Source files do not prove that a migration or configuration is deployed.

## Supabase project
- Project reference previously supplied: `knglmezxlekrthwutzcr`
- Project URL previously supplied: `https://knglmezxlekrthwutzcr.supabase.co`
- Never include service-role keys, worker secrets, Vault values, or user credentials in repository documentation.

## Previously confirmed migration history
These migrations were previously reported deployed:
- `202612250001_core_schema.sql`
- `202612270001_tasks_compatibility.sql`
- `202612280001_documents_metadata.sql`
- `202612280002_activity_events_append_only.sql`
- `202612280003_documents_reliable_lifecycle.sql`

The hosted deployment status of `202612290001_workflow_automation_engine.sql` was not verified. Do not claim it is live without checking the current Supabase migration history through an authorized, read-only method.

## Documents backend
- Private Storage bucket previously reported: `nexora-documents`, 25 MiB maximum.
- Document lifecycle cleanup worker and minute schedule were previously reported deployed and successful.
- Do not modify its schedule, worker, Vault configuration, or secrets without explicit authorization.
- Documents service depends on metadata columns and RPCs. Review exact definitions and authorization in migrations `202612250001`, `202612280001`, `202612280003`, and any demonstrated dependency.
- Relevant RPC names previously identified: `begin_document_upload`, `complete_document_upload`, `abandon_document_upload`, `update_document_metadata`, `set_document_archived`, `begin_document_version_upload`, `complete_document_version_upload`, and `request_document_deletion`.
- Review RLS, RPC execution grants, Storage SELECT/INSERT/UPDATE/DELETE policies, organization folder assertions, document ownership, and cross-tenant identifier manipulation.
- Do not treat frontend `.eq('organization_id', ...)` filters as authorization.

## Workflow engine
Files previously identified:
- Active local v1 migration: `supabase/migrations/202612290001_workflow_automation_engine.sql`
- v1 worker: `supabase/functions/workflow-worker/`
- v2 review worker: `supabase/functions/workflow-worker-v2/`
- v2 review migration: `supabase/review_migrations/202612290002_workflow_engine_completion.sql`
- v2 rollback: `supabase/manual_rollbacks/202612290002_workflow_engine_completion.sql`
- v2 review schedule/config fragments: `supabase/review_schedules/` and `supabase/review_config/`
- `202612290002_workflow_automation_engine_counter.sql` is a manual rollback for v1, not the v2 rollback.

## Workflow v2 promotion blockers from prior independent review
Do not promote or activate v2 until the following are fixed and validated:
1. Task ID validation has a NULL regex bypass and incorrect precedence in the reviewed version. Ensure action taskId/task_id then event taskId/task_id then empty string before regex validation.
2. v2 rollback must restore the exact v1 action-level lease recovery behavior, not a run-level-only replacement; drain guard must account for pending runs and unresolved approvals.
3. v1 approval authorization bypass, multi-approval stall, lock-order and non-sequential claim defects require resolution.
4. v1 service-role worker RPC exposure during mixed-version operation requires review/remediation.
5. Additional concerns included broad RLS policies, archive/immutability, trigger-depth bypass, activity append-only coverage, and terminal status normalization.
6. No disposable PostgreSQL proof was available at that time for syntax, RLS, grants, triggers, concurrency, idempotency and rollback.

These are findings from an earlier review, not a guarantee that current source is unchanged. Re-audit current files before any decision.

## Deployment boundary
No migrations, Edge Functions, workers, schedules, Vault secrets, cron jobs, bucket policies, or production data may be changed without explicit maintainer approval and a safe validated plan.
