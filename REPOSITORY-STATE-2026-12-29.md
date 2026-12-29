# Nexora — Repository State and Transfer Notes

**Snapshot date:** December 29, 2026. Reconfirm every item against the live checkout before taking action.

## Local Git state reported by maintainer
- Root: `C:/Users/pujar/business-operations-platform`
- Branch: `feat/workflow-automation`
- HEAD: `f9d31bd feat: complete core business operations modules`
- Prior visible commits included `aa7225a`, `760b90a`, `4e4af92`, and `b4d1834`.
- No staged changes were reported.
- Modified tracked files included `.gitignore`, `.prettierignore`, `.vscode/settings.json`, `README.md`, package manifests, application entrypoints, Dashboard, Customers, Documents, Finance, Tasks, Workflows, E2E specs, and `tsconfig.app.json`.
- New untracked implementation included auth/backend providers, Dashboard implementation/tests, Documents tests/services, Tasks provider/tests, Workflows automation/runtime/tests, backend services/types, and `supabase/` source.
- `git remote -v` had no output at the time. GitHub has since been created separately; check the current remote configuration.

## Core current source to classify and preserve
- `src/`
- `public/` (actual runtime assets only; exclude repair/temporary scripts)
- `tests/`
- `supabase/` (active migrations, functions, config, verification, rollback and explicitly review-only material)
- root build/test/tool configuration and package manifests
- engineering docs, README, and sanitized `.env.example`

## Do not blindly include these untracked items
The supplied status showed many historical/staging artifacts. Keep local copies but exclude from canonical publication unless a specific file is verified as required:
- ZIP bundles and duplicate archives
- `Screenshots/` historical working captures
- root `candidate/` duplicate tree (canonical review-only work is expected under `supabase/review_*`; verify)
- nested `business-operations-platform/` copy
- `nexora_backend_foundation*` bundles/directories
- `nexora_documents/` and `nexora-documents-module/` staging copies
- `nexora-document-lifecycle-bundle/` installer bundle if its canonical implementation is already in `supabase/` and `src/`
- one-off repair/install/staging PowerShell scripts unless deliberately promoted to maintained tooling
- malformed shell-generated filenames beginning with `erspujar...` or `t ...`

## Security observations from supplied inspection
- `.env.local` was ignored by `.gitignore` and `git ls-files -- .env.local` returned no tracked path at the time.
- `.env.example` existed and must be checked for placeholders only.
- `.mcp.json` existed untracked and must not be published until fully inspected and sanitized; default treatment is exclude.
- `gitleaks` was not installed at the time of inspection.
- The supplied scanner used a limited set of regular expressions. It is not a complete secret audit.
- The root `.gitignore` included `.env`, `.env.*`, `!.env.example`, `.env.local`, keys/certificates, node_modules, dist and Playwright outputs.
- CRLF/LF messages were warnings, not proof of code errors. Do not mass-normalize line endings as part of repository onboarding.

## GitHub state reported by maintainer
- Public repository: `https://github.com/pujarganesh16-sketch/nexora`
- Website upload created a commit for `PROJECT-HANDOFF-2026-12-29.md` and README is present.
- Reconcile the remote history with local history. Do not force-push or overwrite the remote README/handoff.

## Transfer principle
Prefer a carefully reviewed Git commit/push preserving local history. A ZIP snapshot can assist review but is not the canonical source of truth and does not preserve Git history.
