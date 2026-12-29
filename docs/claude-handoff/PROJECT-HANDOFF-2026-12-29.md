# Nexora — Project Handoff (29 December 2026)

## Purpose
Nexora is a multi-tenant Business Operations and AI Automation SaaS. The immediate engineering goal is to stabilize and complete the core operations modules while protecting tenant boundaries and preserving reliable backend workflows.

## Current product areas
- Dashboard / Overview
- Customers
- Tasks and Operations
- Documents and document lifecycle
- Finance / Invoices
- Workflow automation
- Future areas: AI Assistant, Analytics, Integrations and Settings

## Core engineering expectations
The product must provide real functionality and complete user journeys, not just presentational UI. Priorities include tenant isolation, authentication and authorization, data integrity, predictable loading/error/empty states, auditability, retries/idempotency and human approval for sensitive actions.

## Repository facts supplied in the handoff
- Local Windows repository: `C:\Users\pujar\business-operations-platform`
- GitHub repository: `https://github.com/pujarganesh16-sketch/nexora`
- Local branch reported: `feat/workflow-automation`
- The local working tree had numerous modified tracked files and important untracked implementation files. Do not assume `git status` is clean or that untracked files are disposable.
- Previously reported local commits (verify current state):
  - `f9d31bd` — feat: complete core business operations modules
  - `aa7225a` — feat: connect workflow triggers to operations events
  - `760b90a` — feat: build workflow automation module
  - `4e4af92` — feat: build task and operations management module
  - `b4d1834` — chore: establish development quality foundation
- GitHub had a separate initial README commit and a handoff commit. The local remote configuration was blank in the last reported inspection. Verify remotes and histories before syncing; do not overwrite either history.

## Important source areas to inspect
- `src/components/auth/`
- `src/components/dashboard/`
- `src/components/customers/`
- `src/components/tasks/`
- `src/components/documents/`
- `src/components/finance/`
- `src/components/workflows/`
- `src/lib/backend/`
- `src/types/`
- `supabase/`
- `tests/`
- `candidate/` (review/candidate material; do not assume production-ready)
- `nexora_backend_foundation/` and `nexora_documents/` (reference material; inspect provenance and compare with canonical source)

## Previously reported implementation/review context — verify against current code

### Documents
A recent implementation report described organization-scoped cloud records, a separate browser-local IndexedDB view, no silent local fallback on cloud errors, masking of prior organization state on switches, and ignoring stale async results after organization/view changes. Reported test outcomes included focused Documents tests and broader Vitest/typecheck/build/lint checks. These were agent-reported results, not independently reproduced here. Re-run relevant checks before relying on them.

### Dashboard
A recent implementation report described task-driven metrics, due/overdue work, status totals, recent activity, search and loading/empty/error/cache states. An independent review previously raised a high-priority concern about TasksProvider potentially retaining or substituting stale/cross-organization local cache data. Verify and resolve tenant isolation before treating Dashboard metrics as trustworthy.

### Workflow automation
Workflow v1 migration/worker and a separate review-only v2 candidate exist. Prior independent SQL review found blockers in candidate validation, rollback compatibility, v1/v2 worker coexistence, authorization and lease recovery. No disposable PostgreSQL evidence was available in the cited review context. Do not deploy either candidate based only on static or agent review.

## Scope boundaries
Do not perform production deployment, Supabase migration push, Edge Function deployment, Vault/cron modification or destructive Git operations without explicit authorization. Before changing a workflow protocol, map all RPC callers, grants, worker versions, schedule configuration, rollback behavior and existing hosted state.

## First-pass task for Claude Code
Build an accurate repository map from actual files. Identify canonical source versus generated/duplicated/reference artifacts. Trace frontend -> backend client/adapters -> Supabase schema/RLS/storage/functions -> tests. Produce an evidence-backed architecture and risk report before proposing implementation priorities. Do not start sweeping refactors.
