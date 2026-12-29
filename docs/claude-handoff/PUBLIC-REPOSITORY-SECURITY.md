# Public Repository Security Checklist

The Nexora repository was reported as public. Treat every committed file and every commit in its reachable history as externally visible.

## Never publish
- `.env.local`, `.env`, real `.env.*` files, private keys, certificates, service-role keys, database passwords, OAuth secrets, API keys, bearer tokens, worker secrets or MCP credentials.
- Production exports, customer data, uploaded documents, database dumps or private logs.
- `.mcp.json` until its complete content is reviewed and all credentials/local-only paths are removed. The default context exporter excludes it.

## Before publishing any working-tree content
1. Review every proposed file, including untracked files, scripts, archives and configuration.
2. Run a maintained secret scanner (for example Gitleaks) against the working tree and the complete Git history.
3. Inspect `.env.example` and ensure it contains placeholders only.
4. Inspect archive contents separately before extracting or uploading them; archives can contain secrets and stale duplicates.
5. Verify `.gitignore` and repository settings, but do not treat ignore rules as proof that a secret was never committed.
6. Review the exact staged diff before each commit. Never use `git add .` as a shortcut.
7. If any credential was ever committed, stop publication. Revoke/rotate it and follow a deliberate history-remediation plan; do not rewrite or force-push without explicit approval.

## Git safety
- Preserve local modified and untracked work.
- No `git reset --hard`, `git clean`, broad restore, force-push or unapproved history rewrite.
- Reconcile the separate local and GitHub histories with a reviewed, non-destructive plan.
- A public repository does not need `.env.local` or MCP credentials for Claude Code to inspect application source.

## Exporter behavior
The included exporter excludes environment files (except `.env.example`, which is scanned), `.mcp.json`, `.git`, dependency/build/cache directories and archive files. It inventories excluded files and excludes files that match its conservative secret-pattern checks. This is a convenience safeguard, not a replacement for Gitleaks and a complete history scan.
