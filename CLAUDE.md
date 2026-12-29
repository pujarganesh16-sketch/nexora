# Nexora — Repository Context and Engineering Rules

## Project identity
Nexora is a multi-tenant business operations and AI automation platform. Its intended product areas include Dashboard, Customers, Tasks, Documents, Finance, Workflows, and future AI Assistant, Analytics, Integrations, and Settings capabilities.

## How to work in this repository
1. Inspect the actual source, Git status, relevant history, tests, and configuration before proposing or making changes.
2. Treat existing modified and untracked files as intentional user work until proven otherwise. Never discard, overwrite, reset, clean, stash, or mass-format them.
3. Prefer a complete, scoped implementation pass: trace the user journey, implement, test, review security/accessibility, and report evidence.
4. Use the smallest relevant change. Avoid unrelated redesigns and broad formatting.
5. Distinguish verified facts, source-level inference, tool-reported results, and unverified hosted behavior.
6. Do not claim a test, browser scenario, database check, or deployment succeeded unless it was actually executed and evidence is available.
7. Keep tenant isolation and authorization server-enforced. Client-side organization filters are not a security boundary.
8. Preserve offline/local behavior where the product supports it, and never silently merge unscoped local data into a cloud tenant.
9. Treat review-only SQL, workers, schedules, configuration fragments, and candidate implementations as non-production. Do not promote them into active deployment paths without an explicit approved plan.
10. Do not deploy, migrate, alter production Supabase resources, change Vault/cron/secrets, or modify hosted infrastructure without explicit authorization.

## Repository safety
- This repository is public. Never publish credentials, tokens, private keys, real customer data, local databases, or personal documents.
- Keep `.env.local`, `.env`, `.mcp.json` (until explicitly sanitized), service-role keys, worker secrets, and private credentials out of Git.
- Scan current files and Git history for secrets before public publication. Ignoring a file today does not remove it from earlier commits.
- Do not use `git reset --hard`, `git clean`, force-push, or broad restore commands.
- Do not blindly use `git add -A`. Review exact paths before staging.
- Preserve Git history and reconcile local and remote histories without force-pushing.
- Prefer Windows PowerShell 5.1-compatible scripts when providing commands for the maintainer's Windows environment.

## Product quality expectations
Nexora should be a reliable, polished multi-tenant SaaS product, not a collection of demo screens. Prioritize complete user journeys, correct data ownership, authorization, meaningful loading/empty/error states, accessibility, responsive behavior, recoverable operations, idempotency, and auditability.

## Agent responsibilities
Codex, Claude Code, and other coding agents are assistants, not authorities. Their claims must be checked against actual diffs, source, tests, and runtime evidence. For independent reviews, ask for exact file paths/line ranges, severity, reproducible reasoning, test coverage, and limitations. Avoid redundant broad audits.

## Current engineering status
See `docs/engineering/PROJECT-HANDOFF-2026-12-29.md`, `docs/engineering/REPOSITORY-STATE-2026-12-29.md`, and `docs/engineering/BACKEND-AND-WORKFLOW-STATUS.md`. These are context documents compiled from development history and must be reconciled against the current checkout before acting; they are not substitutes for source inspection.
