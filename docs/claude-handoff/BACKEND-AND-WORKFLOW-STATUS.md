# Backend, Supabase and Workflow Status

This document records prior handoff context; verify the live Supabase project before relying on deployment claims.

## Supabase project
- Project ref reported: `knglmezxlekrthwutzcr`
- URL reported: `https://knglmezxlekrthwutzcr.supabase.co`
- Do not put service-role keys, worker secrets or access tokens in this document, source snapshots or public Git.

## Previously reported deployed migrations
- `202612250001_core_schema.sql`
- `202612270001_tasks_compatibility.sql`
- `202612280001_documents_metadata.sql`
- `202612280002_activity_events_append_only.sql`
- `202612280003_documents_reliable_lifecycle.sql`

These were previously described as deployed; verify migration history in the correct hosted project before making further database changes.

## Documents infrastructure (previously reported)
- Private Storage bucket: `nexora-documents`
- Maximum object size: 25 MiB
- Document lifecycle worker reportedly deployed and scheduled every minute; prior check returned HTTP 200/succeeded.
- Vault secret names were reported as `nexora_document_worker_project_url` and `nexora_document_worker_secret`. Values must never be copied or disclosed.
- Do not modify the document cleanup schedule or infrastructure as part of unrelated work.

## Workflow automation files
- Active local v1 migration: `supabase/migrations/202612290001_workflow_automation_engine.sql`
- Review-only v2 candidate: `supabase/review_migrations/202612290002_workflow_engine_completion.sql`
- Duplicate v2 candidate copy reported under `candidate/supabase/migrations/`
- Manual rollback for v2: `supabase/manual_rollbacks/202612290002_workflow_engine_completion.sql`
- `202612290002_workflow_automation_engine_counter.sql` was identified as a manual rollback for v1, not v2.
- v1 worker: `supabase/functions/workflow-worker/`
- v2 worker: `supabase/functions/workflow-worker-v2/`
- v2 config/schedule fragments were described as review-only.
- Hosted deployment status of workflow migration `202612290001` was not verified.

## Prior independent review findings (not yet independently revalidated)
- v1 concerns included approval authorization, multiple-approval progression, lock ordering and non-sequential claim behavior.
- v2 candidate concerns included task ID validation/null handling, rollback restoring the wrong lease recovery behavior, mixed-version service-role RPC execution, and incomplete drain/rollback guards.
- Other issues raised included broad RLS policies, workflow immutability, trigger-depth bypass considerations, append-only audit verification and terminal status normalization.
- No disposable PostgreSQL evidence for syntax, grants, RLS, triggers, concurrency, idempotency or rollback was available in that review context.

## Deployment boundary
Do not push migrations, deploy functions, change Vault, alter cron or modify production configuration without explicit approval. Before any deployment, independently validate SQL against a disposable PostgreSQL/Supabase environment and verify rollback, RLS, grants, triggers, concurrency and worker compatibility.
