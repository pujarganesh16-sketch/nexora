# Nexora Workflow Automation — Independent Engineering Audit

**Review date:** 28 December 2026  
**Primary source inspected:** `Nexora-Workflow-Updated-20261228-210705.zip` (36 archive entries; source snapshot captured at approximately 21:07)  
**Additional source:** worker code and local command output pasted directly in the conversation, plus the Copilot repair summaries.  
**Important scope limit:** The later local snapshot reportedly created at 21:36 was not uploaded. Findings tied to the 21:07 archive are evidence about that archive, not a claim that every finding remains in the current working tree. The pasted later worker code is reviewed separately where relevant.

## Executive decision

**Do not deploy the workflow migration or worker yet.** The reviewed source is a useful foundation, but the uploaded snapshot contains execution-state, approval, idempotency, sequencing, rollback, and application-authority gaps. Some later repair reports say these were changed, but the latest actual files were not supplied, and the reported local checks do not verify PostgreSQL behavior.

This audit did not connect to or modify hosted Supabase. No migration, Edge Function, Vault secret, or Cron schedule was applied.

## Evidence-based findings

### WF-01 — Workflow action claims do not preserve action order

**Severity: Critical**  
**Evidence:** `supabase/migrations/202612290001_workflow_automation_engine.sql`, `claim_next_workflow_action()`, approximately lines 494–568 in the uploaded snapshot.

The claim query orders candidate actions by `created_at` but does not assert that all lower `action_index` values for the same execution have succeeded. Two workers can claim different actions in the same workflow concurrently. Even a single batch can advance out of order if several queued actions are already eligible.

**Required invariant:** An action at index N may be claimed only when every action for the same organization/execution with `action_index < N` is `succeeded`. The run must be non-terminal, and no unexpired approval may block that action. The row claim and state transition must be atomic and safe under concurrent workers.

### WF-02 — Multiple approvals can strand previously approved actions

**Severity: Critical**  
**Evidence:** `decide_workflow_approval()`, approximately lines 359–483 in the uploaded snapshot.

When the final pending approval is decided, the function queues only the action referenced by the approval being decided. Earlier approved actions remain `awaiting_approval`. The parent can be queued while an earlier child action remains unclaimable.

**Required invariant:** Each approved action becomes `queued` immediately (subject to execution still being non-terminal). The worker's sequential claim rule then ensures later actions cannot pass earlier actions. A parent run transitions out of `awaiting_approval` only when no undecided required approvals remain.

### WF-03 — Approval lock order permits deadlock

**Severity: Critical**  
**Evidence:** `decide_workflow_approval()` locks its approval row first, then locks the parent `workflow_runs` row, then updates other approval rows for the execution.

Two concurrent decisions on different approvals for the same execution can each lock their own approval row; one obtains the parent lock and then needs the other approval row, while the second holds that approval row and waits for the parent. This is a lock cycle.

**Required invariant:** Resolve the parent identifiers without locking; lock the parent execution first; then lock all relevant approval rows in a deterministic order. Every decision/expiry/rejection path must use the same lock order.

### WF-04 — NULL approval decision is not rejected by the current predicate

**Severity: High**  
**Evidence:** `if p_decision not in ('approved', 'rejected') then ...`.

In SQL, `NULL NOT IN (...)` evaluates to NULL rather than TRUE. A NULL decision can therefore fall through the guard, update the row with a NULL decision, and return a misleading success result.

**Required invariant:** Use `p_decision IS NULL OR p_decision NOT IN (...)` (or an equivalent explicit validation) and test NULL input.

### WF-05 — Approval authorization is membership-only in the uploaded snapshot

**Severity: High**  
**Evidence:** `decide_workflow_approval()` checks `public.is_org_member(...)`; it does not check an authorized role or assigned-approver policy when `approver_id` is NULL.

Any organization member who is not the requester can approve an unassigned approval. That is not equivalent to a controlled owner/admin/assigned-approver policy.

**Required invariant:** An approval decision must be authorized by a specific server-side policy. At minimum, enforce an assigned approver if present; otherwise require an approved organization role using the existing `has_org_role()` helper or an explicit policy. Never trust a client-provided role or approval flag.

### WF-06 — Approval expiry has no independent scheduled processor in the reviewed files

**Severity: High**  
**Evidence:** The uploaded migration handles expiry only when `decide_workflow_approval()` is called. The uploaded workflow schedule invokes the worker, but no expiry processor is shown in the migration/schedule in that snapshot.

An expired approval may remain pending indefinitely if no one attempts to decide it. A claim query that blocks on any undecided approval can therefore leave a run stalled.

**Required invariant:** Add a service-only, bounded expiry processor and schedule/invoke it reliably. Expiry processing must use the same parent-first lock order, close pending approvals, cancel affected actions, and terminalize the parent atomically.

### WF-07 — The 21:07 worker does not use the idempotency key

**Severity: Critical**  
**Evidence:** In the uploaded 21:07 worker, `ClaimedAction` does not include `idempotency_key`, and `Create task` calls `admin.from('tasks').insert(...)` directly. The later worker source pasted in chat includes an `idempotency_key` property but still does not use it in the insert/RPC path.

If a task insert succeeds but the worker crashes before `complete_workflow_action()`, a retry can create a duplicate task.

**Required invariant:** Task creation must go through a database operation that atomically enforces a durable idempotency key scoped to organization and action. A pre-insert lookup or in-memory cache is insufficient. The function should return the previously created task for a repeated key.

### WF-08 — Worker retry classification is too broad in the pasted implementation

**Severity: Critical**  
**Evidence:** The later worker code pasted in chat calls `fail_workflow_action(... p_retry: true)` for every caught error.

Malformed input, unsupported action, authorization denial, invalid task status, and other permanent errors should not be retried like transient timeouts or temporary database/network failures.

**Required invariant:** Define typed permanent/transient worker errors. Retry only transient failures, with bounded attempts and backoff. Report metrics from the actual database result, not from an assumed `p_retry` value.

### WF-09 — Worker lease renewal in the pasted implementation is not awaited or checked

**Severity: Critical**  
**Evidence:** The later pasted worker uses `setInterval(() => { void admin.rpc('renew_workflow_action_lease', ...) }, ...)`.

The renewal call is fire-and-forget. Errors and `false` results are ignored. The worker can continue performing side effects after its lease has been lost. Clearing the interval does not wait for an in-flight renewal to settle.

**Required invariant:** Use an awaited/managed renewal loop with an abort signal. Any failed/false renewal must mark the lease as lost, prevent completion, and stop further side effects where possible. Completion must still be fenced by the database lease token. The handler should receive a cancellation signal if long-running.

### WF-10 — Task action payloads do not align with the actual task schema/runtime

**Severity: High**  
**Evidence:** `tasks` in `202612250001_core_schema.sql` uses lower-case priorities `low`, `medium`, `high`, `urgent`; `202612270001_tasks_compatibility.sql` allows statuses `todo`, `in_progress`, `in_review`, `blocked`, `done`, `cancelled`. The old worker defaults priority to `Medium`. The local runtime obtains task ID from `event.data.taskId`, while the old worker expects `action_input.taskId`.

The shown update query also does not select/verify the affected row count. An update affecting zero rows can be treated as successful if no SQL error is returned.

**Required invariant:** Validate action input with server-side schemas; normalize only supported enum values; persist trusted trigger payload in the action/execution context; update task by organization and ID; verify exactly one task was changed. A missing, foreign-tenant, or invalid task must be a permanent failure.

### WF-11 — “Record workflow execution” is a fake success in the 21:07 worker

**Severity: High**  
**Evidence:** The uploaded worker returns `{ recorded: true }` without writing any record. The existing runtime's `Record workflow execution` action is also a no-op.

**Required invariant:** Either implement a real append-only audit/activity event with a durable transaction, or reject this action type in the server-side allowlist. Never return success for a no-op.

### WF-12 — `recover_expired_workflow_leases()` does not recover action leases in the uploaded snapshot

**Severity: Critical**  
**Evidence:** The uploaded function updates only `public.workflow_runs`; the worker claims leases on `public.workflow_execution_actions`. The action lease can expire while its row remains `running` forever.

A later Copilot report says action recovery was added, but the newer migration was not uploaded. That later repair is therefore **not independently verified**.

**Required invariant:** Recover action leases as well as parent leases. Use deterministic row locking and bounded attempts. Requeue a transiently interrupted action only if its idempotency design permits safe replay; otherwise fail it for operator intervention. Reconcile the parent status in the same transaction.

### WF-13 — Worker failure path is not fully fenced in the uploaded snapshot

**Severity: High**  
**Evidence:** `fail_workflow_action()` selects the action by lease token, then updates by action ID alone. There is no `FOR UPDATE` on the row and the update does not repeat the lease-token/status/expiry predicate. A concurrent renewal/completion/recovery could race with this state transition.

The later local report says the function was changed, but exact latest SQL was not supplied.

**Required invariant:** Lock the parent first, then action row; revalidate organization, execution, status, token and expiry in the final conditional update; return an explicit structured result (`retry_scheduled`, `terminal_failed`, `lease_lost`) rather than a boolean that cannot describe the outcome.

### WF-14 — The parent execution claim API is a second, unused queue model

**Severity: High**  
**Evidence:** The migration defines `claim_next_workflow_execution()` as well as `claim_next_workflow_action()`. The worker calls the action claim RPC. The execution claim RPC has its own parent lease fields and appears to represent a competing queue strategy.

Two independent claim models create confusion about who owns execution leases, retry counts, and parent status. In the uploaded snapshot, action worker claims do not set parent lease token/expiry, while execution claims do.

**Required invariant:** Choose a single queue model. For sequential action execution, action rows should be the unit of work and the parent should be an aggregate state, not a separately claimable job, unless there is a clearly defined orchestrator lease with distinct responsibilities.

### WF-15 — Workflow definition snapshot/versioning is not implemented in the uploaded source

**Severity: High**  
**Evidence:** The migration creates `workflow_versions` and adds `version`/`definition` columns. `start_workflow_execution()` reads `v_workflow.version` and `v_workflow.actions`, but no version row is inserted and no transactional workflow update/version increment path is present in the uploaded `workflowAutomation.ts` or workflow UI. The frontend type still says `version: 1`.

**Required invariant:** On every workflow create/update, lock the workflow row, normalize/validate the definition, increment the version, write an immutable snapshot, and ensure every execution references the immutable snapshot/version it actually ran.

### WF-16 — LocalStorage and Supabase are competing workflow systems

**Severity: Critical**  
**Evidence:** In the uploaded snapshot, `workflows-module.tsx` uses `loadWorkflows()`, `saveWorkflows()`, and `loadExecutions()`; `runtime.ts` loads workflows and writes execution history to localStorage; `Dashboard.tsx` calls `processWorkflowEvent()`; `workflowAutomation.ts` defines `startWorkflowExecution()` but the inspected source has no caller.

The new remote panel is rendered but does not make Supabase authoritative for definitions or event dispatch.

**Required invariant:** Explicitly select one mode per authenticated session. Backend-enabled mode reads/writes definitions and starts execution remotely; offline mode uses local persistence/runtime. Never dispatch the same business event through both paths.

### WF-17 — The manual rollback is incomplete in the uploaded snapshot

**Severity: Critical**  
**Evidence:** `supabase/manual_rollbacks/202612290002_workflow_automation_engine_counter.sql` drops only `claim_next_workflow_execution`, `recover_expired_workflow_leases`, `start_workflow_execution`, and `decide_workflow_approval`. It does not drop the action worker RPCs (`claim_next_workflow_action`, `renew_workflow_action_lease`, `complete_workflow_action`, `fail_workflow_action`). It does not restore authenticated `workflow_runs` INSERT/UPDATE/DELETE grants revoked by the forward migration. It does not drop all indexes/constraints introduced on `workflow_runs`. It drops the new status check and immediately reinstates the old one without translating rows from `queued`, `awaiting_approval`, `succeeded`, or `failed` back to the old values. The new `updated_at` column is not dropped.

**Required invariant:** Rollback must be complete and tested in disposable PostgreSQL. Before reinstating the old status check, explicitly map all new statuses to old statuses. Restore prior privileges exactly. Drop every new worker RPC, index, constraint and column in dependency-safe order. Do not call a rollback safe until it has been executed and verified against a database created from the full migration chain.

### WF-18 — The migration structure test is not a PostgreSQL test

**Severity: High**  
**Evidence:** `automation-migration.test.ts` reads SQL text and checks for substrings/regex matches. It does not parse or execute PostgreSQL statements, validate function bodies, grants, FK targets at runtime, transaction behavior, concurrency, or RLS.

**Required invariant:** Keep lightweight structure tests, but add real PostgreSQL migration tests in a disposable database. Include concurrent claim/approval/idempotency cases and `SET ROLE` privilege/RLS checks.

## What is known from the later Copilot report versus independently inspected

The latest report says the local source was changed to add task idempotency RPCs, server-side task update RPCs, action recovery, lease renewal checks, action validation and sibling cancellation. Those statements are treated as **reported changes only** because the 21:36 archive was not uploaded. No claim in this document assumes those edits failed or passed; they simply have not been inspected in their latest form.

The later worker code pasted directly in chat still shows direct `tasks.insert()`, a non-awaited lease renewal interval, blanket retries, and a fake `Record workflow execution` success. If that snippet is the current worker, those defects remain. If it is an older copy, the latest local source must be used to verify the reported repairs.

## Required acceptance gates before staging

1. PostgreSQL parses and applies the full migration chain from an empty disposable project.
2. The manual rollback runs successfully on a disposable DB after representative workflow/action/approval rows are created.
3. Cross-organization reads/writes are denied; authenticated direct writes to `workflow_runs` and worker tables are denied.
4. Approval tests cover self-approval, member-vs-admin role, assignment, NULL decision, expiry, rejection, multiple approvals and simultaneous decisions.
5. Worker tests cover ordered claims, concurrent claims, expired action leases, lease loss, permanent/transient error classification, crash-after-side-effect idempotency, sibling cancellation and parent finalization.
6. Edge Function passes `deno check` and is invoked with the intended server-only credential in an isolated environment.
7. Authenticated Playwright proves the remote workflow path; offline tests prove the local fallback is exclusive, not duplicated.
8. Workflow version snapshots and append-only activity events are exercised, not only schema-created.
9. Full project typecheck, lint, unit tests, production build and focused E2E all pass.

## Operational boundary

The reviewed archive is a source snapshot. It does not prove the latest Windows working tree. The assistant cannot directly execute PowerShell or edit files in the user's local VS Code session. No hosted Supabase resource was accessed or modified during this review.
