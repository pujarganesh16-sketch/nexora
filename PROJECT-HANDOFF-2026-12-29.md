# Nexora — Engineering Project Handoff

**Snapshot date:** 2026-12-29  
**Purpose:** Preserve the important product, architecture, implementation, security, and collaboration context accumulated during Nexora development so a cloud-based coding/review agent can onboard without relying on chat history.

> **Evidence discipline:** This document combines user-provided project context, prior tool/agent reports, and engineering decisions. Statements marked *reported* have not necessarily been independently re-verified against the current working tree or hosted Supabase project. Treat the repository, current diffs, tests, and deployed database as the source of truth.

## 1. Product overview

Nexora is a multi-tenant business operations and AI automation SaaS platform. The intended experience is a polished, reliable operational workspace for businesses, with real data and complete workflows rather than static demo screens.

Core and planned areas:

- Dashboard — task-oriented operational overview.
- Customers.
- Tasks.
- Documents — metadata, file lifecycle, versions, archive, deletion, and offline/local mode.
- Finance — invoices and related customer/finance workflows.
- Workflows — event-driven automation, execution, approvals, notifications, retries, and auditability.
- Future areas: AI Assistant, Analytics, Integrations, and Settings.

Longer-term product direction includes email intake, AI extraction and validation, human approval, Google Sheets integration, invoice/report generation, reliable retries/idempotency/audit trails, and human approval for sensitive actions.

## 2. Technology and local development environment

Last reported local stack (verify current lockfiles before relying on versions):

- Windows PowerShell 5.1.
- Node.js 26.14.0; npm 11.21.3.
- React 19.3.1; TypeScript 7.1.2; Vite 8.4.6.
- Vitest 5.1.2; Playwright 1.66.1.
- Supabase JS 2.121.0; Supabase CLI 3.8.0; Deno 2.9.10.
- Oxlint used for scoped linting; Prettier used for formatting checks.

Previously reported environment limitations: Docker and `psql` were not installed. Recheck before designing local PostgreSQL integration tests.

Local project path previously reported: `C:\Users\pujar\business-operations-platform`. Do not assume this path exists in a cloud environment.

## 3. Git and repository state

Last known Git context:

- Local branch: `feat/workflow-automation`.
- No Git remote was configured at the last check.
- Working tree contained substantial modified and untracked work.
- There was no root `AGENTS.md` at the last check.
- Current Git status, exact diffs, staged state, branch history, and ignored files must be re-inspected before creating a GitHub snapshot.

**Repository bootstrap decision:** Create a separate **private** GitHub repository named `nexora`, initially empty (do not initialize README, `.gitignore`, or license remotely). Connect the existing local Git repository to it only after a secret/file-scope preflight. Preserve existing history and all intended modified/untracked files. Do not blindly `git add -A` before inspecting ignored files, staged changes, diffs, and secrets.

Do not use destructive Git operations (`reset --hard`, `clean`, broad restore), and do not overwrite/erase pre-existing work. Do not stage, commit, push, or change remotes without explicit task scope and a verified file list.

## 4. Supabase project context

Previously reported Supabase project:

- Project reference: `knglmezxlekrthwutzcr`.
- Project URL: `https://knglmezxlekrthwutzcr.supabase.co`.
- Private Storage bucket: `nexora-documents`.
- Bucket maximum file size: 25 MiB.

Never put service-role keys, personal access tokens, database passwords, Vault values, worker secrets, or `.env` contents in Git or this handoff document. Use environment-specific secret management.

Previously confirmed as deployed (per earlier project context):

- `202612250001_core_schema.sql`
- `202612270001_tasks_compatibility.sql`
- `202612280001_documents_metadata.sql`
- `202612280002_activity_events_append_only.sql`
- `202612280003_documents_reliable_lifecycle.sql`

The `nexora-documents` bucket was reported private with a 25 MiB limit. Base Storage folder-membership policies were source-confirmed in the core migration. These facts do not substitute for checking the live project.

Document worker infrastructure was previously reported deployed, with a once-per-minute Cron job returning HTTP 200. Vault secret *names* previously reported:

- `nexora_document_worker_project_url`
- `nexora_document_worker_secret`

Do not modify document cleanup schedules, worker configuration, Vault secrets, Storage policies, buckets, or hosted resources without an explicit change request and safe review plan.

## 5. Documents module — current engineering status

### Product and security requirement

Cloud Documents must display only records authorized for the active organization. Legacy IndexedDB documents have no reliable organization ownership and must never be silently merged into an organization's cloud list or assigned to an organization by inference.

Local/offline documents must remain preserved and usable through a clearly separate local-only mode/view. There must be no silent import or destructive migration.

### Codex implementation report (2026-12-29; source verification pending)

Codex reported changes to:

- `src/components/documents/documents-module.tsx` (already had pre-existing modifications; its full diff cannot be attributed to this pass).
- `src/components/documents/documents-module.test.tsx` (new).
- `src/lib/backend/documents.list.test.ts` (new).

Codex reported:

- Cloud Documents display only organization-scoped backend rows.
- IndexedDB data remains available in a separate local-only view and is not automatically imported.
- Cloud fetch failure shows error/retry without substituting local rows.
- Organization changes mask previous rows, selection, dialog, and preview.
- Late list, upload, delete, and preview results are ignored after organization/view changes.
- Offline listing and preview remain available.
- Backend document/version/activity queries include organization filters.
- Migration source defines organization-membership RLS for document/version reads and membership-checked Storage policies for linked reads and registered uploads.
- Hosted policies and resources were not verified.

### Codex-reported validation (not independently executed here)

- Focused Documents Vitest: 24 passed.
- Full `npm test`: 104 passed across 20 files.
- `npm run typecheck`: passed.
- `npm run build`: passed, with Vite large-chunk warning (>500 kB).
- `npm run lint`: passed with warnings.
- Scoped Oxlint: passed with 5 warnings in `documents-module.tsx` (effect state updates, callback dependencies, memo dependencies).
- Scoped Prettier check: passed.
- `git diff --check`: passed, with line-ending conversion notices.
- Documents Playwright E2E: not run because port 5173 was occupied and listener did not return HTTP.

### Independent review status

The latest Antigravity report in the conversation is **stale**: it states the Codex implementation had not landed, says `documents-module.test.tsx` did not exist, and repeats the earlier pre-fix baseline findings. It did not complete the assigned follow-up review. Do not treat its BLOCKED verdict as a review of the Codex implementation.

The outstanding review should inspect the latest on-disk files and tests, then assess:

- Org A → B masking and delayed stale responses.
- Async protections for list, preview, download, create/upload, metadata edit, archive, delete, and new-version upload.
- Blob URL cleanup and unmount/view-switch behavior.
- Offline/local preservation.
- RLS and RPC authorization/grants for all Documents backend operations.
- Storage read/upload/update/delete policy coverage and organization/document path binding.
- Accessibility and modal behavior, if changed.

Source-level migration inspection is not hosted verification. PostgreSQL, RLS, Storage, and hosted Supabase behavior remain unverified unless tested in a safe environment.

## 6. Dashboard — implementation and review status

A task-driven Dashboard Overview implementation was previously reported in:

- `src/Dashboard.tsx` (tracked file with pre-existing modifications).
- `src/components/dashboard/dashboard-overview.tsx` (new at the time).
- `src/components/dashboard/overview-model.ts` (new at the time).
- `src/components/dashboard/dashboard-overview.test.tsx` (new at the time).
- `src/components/dashboard/overview-model.test.ts` (new at the time).

Reported features:

- Task counts, overdue/due-soon work, priority action queue, status totals, recent task activity.
- Loading, empty, unavailable, migration, and cache states.
- Overview search filters tasks/actions and activity.
- Action queue excludes closed tasks, prioritizes overdue, priority, and due date, and is limited to five items.

Antigravity's earlier Stage 2 review verdict was **APPROVED WITH REQUIRED FIXES**. No Critical issues were reported in the five Dashboard files. Important High finding:

- TasksProvider can expose an unscoped shared `nexora.tasks.v1` local cache across organizations, retain old state during org switch, accept stale async responses, and fall back to that unscoped cache on backend fetch errors.

Other reported medium/low follow-ups included:

- Search breakpoint gap between 640 and 767 px.
- Search filtering after top-five slicing.
- Date snapshot frozen until reload/task update and date validation concerns.
- Lexicographic timestamp sorting.
- Historical activity badges showing current task status.
- Missing clear-search and some search fields.
- Cache warning accessibility role.
- Static demo copy, org-change ref reset, and non-clickable overview rows.

A separate Playwright attempt reached the unauthenticated login screen rather than Dashboard. It did not validate the signed-in Dashboard. A signed-in manual session had previously displayed the expected task metrics, but that is not comprehensive E2E evidence.

Dashboard follow-up instruction files were created in a previous conversation session, but their files should not be assumed present in this repository until checked.

## 7. Workflows — high-risk items; deployment blocked

Workflow source files previously reported:

- Active local v1 migration: `supabase/migrations/202612290001_workflow_automation_engine.sql`.
- Review-only v2 candidate: `supabase/review_migrations/202612290002_workflow_engine_completion.sql`.
- Duplicate v2 candidate: `candidate/supabase/migrations/202612290002_workflow_engine_completion.sql`.
- v1 worker: `supabase/functions/workflow-worker/`.
- v2 worker: `supabase/functions/workflow-worker-v2/`.
- Candidate worker copy: `candidate/supabase/functions/workflow-worker/`.
- `202612290002_workflow_automation_engine_counter.sql` is a manual rollback for v1, not the v2 rollback.
- Actual v2 rollback previously identified: `supabase/manual_rollbacks/202612290002_workflow_engine_completion.sql`.

**Important:** Hosted deployment status of workflow migration `202612290001` was unverified. Do not describe v1 or v2 as live without current verification. Do not promote or deploy v2 until PostgreSQL/integration validation and security findings are resolved.

Earlier independent SQL review verdict was **BLOCKED**. Reported high-priority issues included:

1. v2 task ID validation had a NULL regex bypass and incorrect precedence; corrected fallback should use action `taskId`/`task_id`, then event `taskId`/`task_id`, then an empty string before regex validation.
2. v2 rollback restored run-level-only expired-lease recovery instead of the v1 action-level recovery body; rollback drain guard needed pending runs/unresolved approvals.
3. v1 approval authorization bypass, multi-approval stall, lock-order and non-sequential claim defects.
4. v2 left v1 service-role worker RPCs executable, risking mixed-version bypass/deadlock.
5. Additional medium issues were reported involving broad RLS policies, archive/workflow immutability, trigger-depth bypass, activity append-only verification, and terminal-status normalization.
6. No disposable PostgreSQL evidence existed for syntax, RLS, grants, triggers, concurrency, idempotency, or rollback.

Earlier local hashes (verify against current files; do not assume unchanged):

- v1 workflow migration: `0BD57906A675CF8507BC3DC36248E7DADD7699D6D7CC885AFBAB6EA69B9093CD`
- v2 review SQL: `342CE13D130C303E00FE05F16EDFA75323F645A8B19ED7C17FB090D9BEEB712E`
- v2 candidate duplicate SQL: same hash as review SQL at that time
- v1 worker: `DE5224CAC2000706A74ABF4A59855C3DAFB398CC104BAC0D351FE86F363DCAA2`
- v2 worker: `EC7B2F213558AE7FA9CF979C3FFD9F29609CB3CC3CCA013FFF07B8E9D818AFB1`
- candidate worker: `A8D833DECC7726F8E224DECA0A7C845AD4D9C1AC5478B896289AAA055318EE84`

Earlier Codex frontend report included cloud-mode v2 workflow integration, cloud definition CRUD, approvals, event dispatch, notifications, and tests. Reported tests/typecheck/lint/Prettier/build passed at the time; Deno network check and Playwright were not completed. This does not remove the SQL deployment block.

## 8. Finance and other known product gaps

A prior independent source review reported that Finance was still localStorage-only and ignored the cloud `useCustomers()` source. Local-only invoice IDs could also trigger cloud workflow events. This should be treated as a known architecture gap pending current-source verification.

Other earlier review concerns (verify before acting):

- Workflow Test could create real cloud executions using fabricated data.
- Approval cards showed raw UUIDs and could approve without sufficient context.
- Workflow editor used free-text enums and allowed empty actions.
- Workflow state was not reset on org switch.
- Dashboard overdue events could write backend state on load.
- Search affordance was inactive outside Overview.
- Documents modals had accessibility concerns.
- Some navigation placeholders were not shipped functionality.

## 9. Engineering and security guardrails

- Treat Codex, Claude, Antigravity, and other agents as bounded assistants—not sources of truth.
- Reconcile agent claims against actual source, diffs, migration SQL, tests, and runtime evidence.
- Prefer one coordinated implementation/review/validation pass over repeated generic audits.
- Preserve all modified and untracked user work.
- No `git reset --hard`, `git clean`, broad `git restore`, or destructive cleanup.
- No staging, committing, stashing, or pushing unless specifically authorized and after a preflight.
- PowerShell scripts must be compatible with Windows PowerShell 5.1.
- Use `git --no-pager` for Git inspection output.
- Never expose secrets in logs, reports, prompts, commits, or GitHub issues.
- No production/hosted Supabase migration push, Edge Function deploy, Vault/Cron/schedule/bucket/RLS changes without explicit approval and a reviewed plan.
- Never claim tests, deployments, or hosted security checks that were not actually executed.
- A client-side `organizationId` filter is not a tenant-security boundary; verify database/RPC/Storage enforcement independently.

## 10. Recommended GitHub / Claude Code cloud onboarding

1. Create a new **private**, empty GitHub repository named `nexora` under the intended owner.
2. Before pushing, inspect `git status --short --branch`, staged and unstaged diffs, untracked files, ignored files, `.gitignore`, `.env*`, credentials, generated artifacts, and secret-scanner output.
3. Decide which current local modifications/untracked files are intended source and documentation. Exclude credentials, real customer documents, local database state, `node_modules`, build outputs, caches, and generated secrets.
4. Preserve the existing branch/history. Create a reviewed snapshot commit only after confirming the exact file set and authorizing the commit.
5. Add the GitHub remote and push the intended branch; verify the remote contains the expected commit and files.
6. Install/authorize the official Claude GitHub App for **this repository only** (least privilege), then select `nexora` for Claude Code Cloud.
7. Give cloud agents read-only review tasks first. Require them to report commit SHA, paths/line ranges, tests actually run, and environmental limitations.

The private GitHub repository is the source-code collaboration surface. Supabase remains the runtime backend. Claude Code Cloud clones repository content into an isolated cloud environment; it does not automatically receive hosted Supabase secrets or prove hosted database configuration.
