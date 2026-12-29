# Repository State Snapshot (reported 29 December 2026)

This is a snapshot of user-provided terminal output and prior inspection notes. It is not a live status report. Re-run `git --no-pager status --short`, `git branch -vv`, `git remote -v`, and `git --no-pager log --oneline --decorate -20` before making Git decisions.

## Modified tracked files reported
- `.gitignore`
- `.prettierignore`
- `.vscode/settings.json`
- `README.md`
- `package-lock.json`
- `package.json`
- `src/App.tsx`
- `src/Dashboard.tsx`
- `src/components/customers/customers-module.tsx`
- `src/components/documents/documents-module.tsx`
- `src/components/documents/types.ts`
- `src/components/finance/finance-module.tsx`
- `src/components/tasks/tasks-module.tsx`
- `src/components/tasks/types.ts`
- `src/components/workflows/persistence.test.ts`
- `src/components/workflows/persistence.ts`
- `src/components/workflows/runtime.ts`
- `src/components/workflows/types.ts`
- `src/components/workflows/workflows-module.tsx`
- `tests/e2e/customers.spec.ts`
- `tests/e2e/documents.spec.ts`
- `tsconfig.app.json`

## Important untracked files/directories reported
- `.env.example` (inspect placeholders; never include actual secrets)
- `.mcp.json` (exclude from export until MCP credentials/config are independently scrubbed)
- `.vscode/extensions.json`
- `.github/nexora-terminal-repair.ps1`
- `BACKEND-SETUP.md`
- `INDEPENDENT_AUDIT.md`
- `Install-NexoraDocumentLifecycle.ps1`
- `src/components/auth/`
- `src/components/customers/customers-provider.tsx`
- `src/components/dashboard/`
- `src/components/documents/documents-module.test.tsx`
- `src/components/tasks/tasks-provider.tsx` and associated tests
- workflow automation event/runtime/worker/panel/notification files and tests under `src/components/workflows/`
- `src/lib/backend/`
- `src/types/`
- `supabase/`
- `nexora_backend_foundation/`
- `nexora_documents/`
- `public/nexora-terminal-repair.ps1`
- ZIP archives `nexora_backend_foundation (6).zip` and `nexora_backend_foundation (8).zip`

The two ZIP archives should be inventoried and compared with extracted folders before deciding whether Claude needs their contents. The exporter inventories archive paths, sizes and hashes but does not unpack or include them automatically.

## Suspicious shell-output artifact names reported
The terminal output showed entries resembling:
- filenames containing `WORKTREE STATUS` and decorative/private-use characters
- filenames containing `DENO V2 WORKER CHECK` and decorative/private-use characters
- `upabasefunctionsworkflow-worker-v2'`

Inspect these literally with `git status --short --untracked-files=all` and `Get-ChildItem -Force`. Exclude them from a curated handoff snapshot unless inspection proves they are legitimate project files. Do not delete them as part of packaging.

## Credential checks reported
- `.env.local` matched `.gitignore` and was not reported as tracked.
- A limited sensitive-pattern scan was run against `.env.local`, `.env.example`, `.mcp.json`, selected VS Code files, scripts and docs; no matches were printed.
- Gitleaks was not installed.
- A limited pattern scan is not proof of secret-free content. Check all export candidates and full Git history with a recognized scanner before public publication.

## Line-ending notices
Git warned that LF would be replaced by CRLF for several working-tree files. This is a line-ending configuration notice, not by itself a test failure or evidence of file damage. Do not bulk-convert files just to silence the warning. Review `.gitattributes`, `core.autocrlf` and repository conventions separately if line-ending consistency becomes a real issue.
