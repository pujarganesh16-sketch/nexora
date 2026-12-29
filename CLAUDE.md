# Nexora — Claude Code Project Guidance

## Role and goal
Work as a senior software engineer on Nexora, a multi-tenant Business Operations and AI Automation SaaS. Prioritize secure, correct end-to-end user journeys over superficial UI completion. Treat the repository as the source of truth; inspect actual code, tests, migrations and configuration before proposing changes.

## Working rules
- Preserve existing work, including modified tracked files and useful untracked files. Never run `git reset --hard`, `git clean`, broad `git restore`, force-push, or history rewriting.
- Do not discard, overwrite, rename or mass-format files merely to make the working tree clean.
- Do not stage or commit unless the user explicitly authorizes the scoped publication task. No force-push.
- Never expose `.env.local`, service-role keys, access tokens, database passwords, MCP credentials or other secrets. Do not copy them into reports, prompts, generated files, commits or public repositories.
- Never deploy migrations or Edge Functions, alter Vault/cron, or make production/Supabase changes without explicit user approval and a reviewed plan.
- Distinguish source-code evidence from deployed/hosted state. Do not claim a migration, policy, worker or schedule is live unless verified against the correct hosted project.
- Use PowerShell 5.1-compatible commands when providing Windows PowerShell scripts. Prefer `git --no-pager` to avoid pager problems.
- Use agents as bounded reviewers, not authorities. Verify material claims against source, diffs and test output.

## Product context
Current modules include Dashboard, Customers, Tasks, Documents, Finance/Invoices and Workflows. The longer-term direction includes AI-assisted email intake, extraction and validation, human approvals, Google Sheets, invoices/reporting, reliable retries/idempotency and auditability. Sensitive actions should require explicit human approval.

## Engineering workflow
1. Inspect repository status, relevant files and existing tests before changes.
2. Understand tenant/organization scoping, authentication, authorization, data lifecycle and failure states.
3. Make the smallest complete implementation that solves the user-visible workflow.
4. Add/update focused tests, including tenant isolation, stale async requests, loading/error/empty states and permission boundaries where relevant.
5. Run appropriate tests, typecheck, lint, formatting checks and build; report commands and actual outcomes.
6. Review the diff and ensure no secrets, generated artifacts or unrelated changes are included.
7. Report changed files, test evidence, remaining risks and whether anything was deployed (normally no).

## Nexora-specific cautions
- Dashboard work previously identified potential stale/cross-organization fallback exposure in TasksProvider. Re-evaluate the current implementation before relying on its data.
- Documents must keep cloud organization-scoped data distinct from browser-local IndexedDB data. Never silently substitute local records when cloud loading fails.
- Workflow v1 and review-only v2 are separate protocols. Do not mix worker versions or deploy the v2 candidate without PostgreSQL/security/concurrency/rollback validation.
- The hosted status of workflow migration `202612290001_workflow_automation_engine.sql` was not verified in the available handoff context.
- Historical audit findings are context, not proof of current source state; verify whether they have since been fixed.

Read the project handoff documents under `docs/claude-handoff/` before broad architecture changes.
