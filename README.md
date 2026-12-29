# Nexora Workflow Engine — Independent Completion Candidate

**Status: review candidate only — NOT deployed, NOT PostgreSQL-validated, and NOT a drop-in overwrite of the latest local repository.**

This package contains a coordinated candidate implementation for the six requested outcomes:

1. One cloud execution authority when Supabase backend mode is configured, with localStorage used only as the exclusive offline fallback.
2. Database-enforced sequential action execution.
3. Bounded retries, idempotent task/notification/audit effects, lease renewal and lease recovery.
4. Multi-approval support with owner/admin or assigned-member authorization, self-approval prevention, expiry, rejection and deterministic parent-first locking.
5. Workflow definition version snapshots, with the executed version recorded on each run.
6. Server-generated append-only activity events for workflow definitions, executions, actions and approvals.

## Source basis and important reconciliation warning

The code is based on the uploaded `Nexora-Workflow-Updated-20261228-210705.zip` source snapshot plus the later 21:45 terminal report and pasted worker output. The user's live Windows repository at 21:45 was not uploaded. Therefore this candidate may not include newer local changes made after the 21:07 archive. **Do not overwrite the live repository wholesale.** Compare each candidate file with the current local file and preserve newer changes.

The new SQL migration is intentionally nested under `candidate/supabase/migrations/`. This prevents it from being discovered by Supabase CLI if the package is extracted into the repository. It should only be moved into the active `supabase/migrations/` directory after reconciling the current 202612290001 migration and validating the SQL in disposable PostgreSQL.

## Candidate contents

- `candidate/supabase/migrations/202612290002_workflow_engine_completion.sql` — additive completion migration: role-enforced approvals, deterministic locking, expiry, sequential claims, lease lifecycle, action-effect ledger, durable notifications, definition snapshots, append-only workflow activity.
- `candidate/supabase/functions/workflow-worker/` — Edge Function entry point and worker using v2 RPCs; no direct service-table writes from the worker.
- `candidate/src/lib/backend/workflowCloud.ts` — cloud CRUD, event dispatch, execution/approval/version queries.
- `candidate/src/components/workflows/` — cloud/offline-exclusive module integration, version/status types, approval/version panel and worker tests.
- `candidate/src/Dashboard.tsx` — sends workflow events to cloud mode when backend-configured and uses local runtime only in offline mode.
- `candidate/supabase/manual_rollbacks/` — non-destructive rollback of the completion migration's RPC/trigger behavior.
- `candidate/supabase/schedules/` — separate Vault-backed worker schedule; does not alter the document-cleanup schedule.
- `candidate/supabase/verification_workflow_engine_completion.sql` — read-only deployment verification queries.
- `candidate/tests/e2e/workflows.spec.ts` — E2E journeys that require an authenticated Playwright storage-state file.

## What I independently checked in this environment

- Parsed all 12 candidate TypeScript/TSX files with the TypeScript compiler parser: **0 syntax parse diagnostics**.
- Independently type-checked `candidate/supabase/functions/workflow-worker/worker.ts` with strict standalone `tsc`: **PASS**.
- Executed a standalone Node smoke harness against the candidate worker: **9 assertions passed** (RPC contract, idempotency key propagation, priority/status normalization, trigger task ID propagation, invalid-status rejection, and permanent-error non-retry behavior).

These checks are not substitutes for the project's full npm test suite, Deno Edge runtime check, or PostgreSQL execution. I did not have the user's Windows working tree, local `node_modules`, Deno runtime, Docker, `psql`, or a PostgreSQL server in this container. The worker was separately strict-type-checked with standalone `tsc`: **PASS**. The user's latest local report independently shows TypeScript, 43 Vitest tests, Oxlint, Prettier and production build passing. The user also ran `deno check --config .\deno.json .\index.ts .\worker.ts` from the function directory successfully against their local worker. Those results apply to their local version at that time, not automatically to every file in this candidate.

## Important unresolved integration points

1. **Task/invoice event producers:** the uploaded source snapshot contains the Dashboard event listener and overdue-task producer, but not the latest modified Task/Finance providers. This candidate wires the event bus to cloud mode, but the current local Task-created/status-changed and Invoice-created/status-changed emitters must be reconciled in the newer Task/Finance files. Do not claim every trigger is connected until those event producers call `dispatchWorkflowEvent` with stable keys and backend task UUIDs.
2. **Task ID mapping:** `Update task status` requires a real backend UUID. Reconcile the latest TasksProvider's `resolveBackendTaskId` mapping in Dashboard event creation; a legacy/local UI ID must not be passed to the worker.
3. **Notification inbox UI:** the candidate writes notifications to a durable, organization-scoped table. The existing notifications surface must read this table in backend mode; otherwise the effect is persisted but not yet surfaced to users.
4. **Approver assignment UI:** the database RPC supports admin assignment to an organization member. The current panel supports approve/reject and defaults unassigned requests to owner/admin approvers; a dedicated assign-approver selector is not included.
5. **Trusted trigger provenance:** the start RPC validates member, workflow, trigger type, condition structure and event size. Client-originated event payloads are still supplied by an authenticated browser. Sensitive task-changing actions are approval-gated and task IDs are tenant-scoped, but high-trust event sources should ultimately be emitted by server-side business transactions/Edge Functions rather than trusting client-supplied facts.
6. **Playwright authentication:** the candidate E2E file skips explicitly when `NEXORA_E2E_STORAGE_STATE` is absent. Configure a dedicated test user/storage state to execute the interaction journeys; do not report skipped tests as passing journeys.

## Safe integration order

1. Compare `candidate/supabase/migrations/202612290002_workflow_engine_completion.sql` against the latest local `supabase/migrations/202612290001_workflow_automation_engine.sql`. Confirm the prerequisites/columns and RPC names match.
2. Compare and reconcile TypeScript files against the latest local 21:45 code. Preserve newer fixes. In particular reconcile TaskProvider backend ID mapping and Task/Invoice event producers.
3. Merge `candidate/supabase/config.toml.fragment` into the existing `supabase/config.toml`; do not replace the whole file.
4. Run format/typecheck/lint/Vitest/build and the configured Deno check against the reconciled live tree.
5. Only then test the complete migration chain in disposable local PostgreSQL/Supabase. Validate grants, RLS, foreign keys, `SECURITY DEFINER` functions, approval races, sequential claims, duplicate effects and lease expiry.
6. Execute `candidate/supabase/verification_workflow_engine_completion.sql` against the disposable DB and run authenticated Playwright tests.
7. Do not apply any migration or schedule to hosted Supabase until all staging checks pass and a deliberate deployment decision is made.

## Scope boundaries still requiring live-repository reconciliation

This is a substantial implementation candidate, not proof that every product integration is finished. The following work is explicitly not represented as complete:

- The uploaded 21:07 archive did not contain the latest TasksProvider/Finance module changes. Reconcile backend task UUID mapping and add the missing Task-created, Task-status-changed, Invoice-created and Invoice-status-changed event producers in the actual 21:45+ local files. The archived Dashboard only emits the overdue-task event.
- The candidate persists workflow notifications in `workflow_notifications`, but the existing notifications UI has not been changed to read that table in cloud mode.
- The approval RPC supports assignment to a specific organization member, but the panel does not yet include a dedicated assign-approver selector. Unassigned approvals are limited to owners/admins.
- The event payload comes from an authenticated browser event producer. The database revalidates workflow membership, enabled state, trigger, conditions, action schemas and tenant-scoped task IDs, but sensitive source facts should eventually be generated inside server-side business transactions.
- The candidate cloud path is wired for the included Dashboard event listener and workflow CRUD. It must be reconciled with newer local event producers before cloud mode is enabled.
- The candidate E2E tests require `NEXORA_E2E_STORAGE_STATE`; without a dedicated authenticated test user they skip by design. Skipped E2E journeys are not passing proof.

## Current local gate evidence supplied by the user

The user's 21:45 local verification reported TypeScript PASS, Vitest **43/43**, Oxlint PASS (five warnings), production build PASS, Prettier PASS, and two workflow interaction E2E failures plus one accessibility pass. The Deno check was subsequently rerun from the function directory with `--config .\deno.json` and passed for both `index.ts` and `worker.ts`. The latest 43-test suite does not contain the candidate's additional six migration contract tests unless those candidate files have been reconciled and run locally.

## Manual rollback

The manual rollback is intentionally located outside `supabase/migrations`. It stops the v2 completion behavior and restores the v1 RPC grants/policy. It deliberately preserves additive data and tables rather than dropping historical version/notification/effect records. It is not a rollback of the original 202612290001 migration, and it must only be used after stopping the worker schedule, draining active runs/actions and reverting the application code to a compatible version. It has not been executed against PostgreSQL.

## Safety

No hosted Supabase resources were accessed or modified. No secrets, `.env` files, `.mcp.json`, or API keys are included. No migrations or schedules were applied.
