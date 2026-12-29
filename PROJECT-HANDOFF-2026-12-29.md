# Nexora — Project Handoff

**Context date:** December 29, 2026  
**Purpose:** Preserve product, architecture, engineering decisions, and outstanding risks for future contributors and coding agents.

## Product vision
Nexora is a multi-tenant business operations platform with AI automation. The product aims to bring day-to-day business work into one workspace: customers, tasks, documents, finance, and workflows, with a reliable backend and human approvals for consequential actions.

Planned/known product areas:
- Dashboard / operational overview
- Customers
- Tasks
- Documents
- Finance / invoices
- Workflows / automation
- Future AI Assistant, Analytics, Integrations, and Settings

The product standard is a cohesive, premium SaaS experience backed by correct data ownership, authorization, useful workflows, responsive UX, accessibility, and dependable failure handling.

## Known technology and development environment
Previously reported local stack:
- Windows PowerShell 5.1
- React 19, TypeScript 7, Vite 8, Vitest 5, Supabase JS 2, Supabase CLI 3, Deno 2, Playwright 1
- Exact installed versions can change; inspect `package.json` and lockfile in the current checkout.
- Docker and `psql` were previously unavailable. Recheck before planning local PostgreSQL validation.

Local repository reported by maintainer:
- `C:\Users\pujar\business-operations-platform`
- Branch: `feat/workflow-automation`
- Five local commits were visible in the supplied `git log` output, with HEAD `f9d31bd` (`feat: complete core business operations modules`).
- The working tree contains many modified tracked files and a large set of untracked files. Preserve all of them until classified.
- The `git remote -v` output was empty at the time of the supplied inspection. A GitHub repository has since been created at `https://github.com/pujarganesh16-sketch/nexora` and contains a README and this handoff uploaded through the website. Inspect current remotes and remote history before reconciliation.

## Product/module status from prior engineering work

### Dashboard
A task-driven Dashboard Overview implementation was reported in `src/Dashboard.tsx` and `src/components/dashboard/`. It includes task counts, overdue/due-soon work, priority actions, status totals, and recent task activity, with loading/empty/unavailable states and overview search.

Previous independent review found a high-priority potential issue in the shared TasksProvider: a global `nexora.tasks.v1` local cache could appear in cloud mode or leak stale organization data after organization changes or backend fetch failures. Other review notes included mobile search breakpoint, filter-before-limit behavior, dynamic date handling, timestamp sorting, and activity status labeling. Later follow-up work may have addressed some items. Verify the current source and tests; do not assume old findings remain open or have been fixed.

A fresh Playwright context previously reached the unauthenticated login screen rather than the authenticated Dashboard. Therefore that browser run did not validate authenticated dashboard behavior.

### Documents
A previous implementation review identified unscoped IndexedDB documents being mixed into cloud organization results, missing organization-switch masking, stale asynchronous result risks, and unverified backend policies.

Codex later reported implementing:
- Cloud Documents lists only organization-scoped backend rows.
- Legacy IndexedDB records remain local-only and are not automatically imported.
- Cloud fetch errors show error/retry without substituting local rows.
- Organization changes immediately mask old rows, selection, dialog, and preview.
- Late list, upload, delete, and preview results are ignored after organization/view changes.
- Offline listing and preview remain available.
- New tests: `src/components/documents/documents-module.test.tsx` and `src/lib/backend/documents.list.test.ts`.

Codex reported 24 focused Documents tests and 104 total tests passing, typecheck/build/lint/Prettier/diff checks passing with noted warnings. These are agent-reported results, not independently rerun in this handoff. Antigravity's purported follow-up review did not actually run against the new implementation; it repeated the old baseline report and then appended the new assignment. Therefore the new Documents implementation still requires genuine independent source review.

The previous review highlighted additional checks: protect download/edit/archive/new-version operations as well as list/preview/upload/delete; verify temporary URL cleanup; inspect RLS, RPC authorization/grants, and Storage policies. Source migration presence is not proof of hosted policy deployment.

### Finance
A previous independent review reported Finance remained primarily localStorage-backed and did not use the cloud customer source consistently. Confirm current source. Treat this as a likely next integration milestone after Documents isolation is independently reviewed.

### Workflows
The workflow engine has active v1 and a review-only v2 candidate. Do not assume v2 is deployed. Do not activate it or deploy it without validated SQL, RLS, grants, concurrency/idempotency tests, rollback correctness, worker compatibility, and explicit authorization.

## Working approach
- ChatGPT serves as engineering lead and reconciles evidence.
- Codex is the primary implementation agent when suitable.
- Claude Code is an independent local/cloud repository inspector and reviewer once connected to the complete repository.
- Antigravity was used as a read-only reviewer but its current baseline quota was reported exhausted; old review output must not be mistaken for a current review.
- Agents must not be treated as proof. Independently inspect source/diffs/test evidence.
- User prefers bundled end-to-end work over repeated fragments and unnecessary manual intermediate steps.

## Important operational boundaries
- No production Supabase migrations, Edge Function deployments, Vault/cron/schedule changes, bucket changes, or hosted modifications without explicit approval.
- Preserve all local modifications and untracked files.
- No destructive Git commands, force-push, or broad staging.
- The public GitHub repository must never contain real credentials, service-role keys, worker secrets, `.env.local`, private customer files, or MCP tokens.

## Immediate repository onboarding objective
Make the complete, canonical local project available in the public GitHub repository safely, retaining Git history and all intended current work. Then connect Claude Code Cloud to that repository. Do not upload old ZIP bundles or duplicate staging snapshots as substitutes for canonical source.
