# Nexora — Public Repository Security Checklist

Nexora's GitHub repository is intentionally public. Treat every committed file and every reachable Git object as publicly accessible.

## Never publish
- `.env.local`, `.env`, real `.env.*` values
- Supabase service-role/secret keys and worker secrets
- GitHub tokens, personal access tokens, OAuth tokens, private keys, certificates
- MCP server credentials or local auth configuration
- Vault values, database passwords, production connection strings
- real customer documents, invoices, names/contact data, exports or backups
- local browser databases, IndexedDB dumps, session cookies, auth tokens

## Review before every public push
1. `git status --short --branch`
2. `git diff --cached --name-only`
3. Inspect every staged file and diff.
4. Run a secret scanner against staged files and Git history (for example, Gitleaks where available).
5. Verify `.env.local` is not tracked and `.mcp.json` is excluded unless fully sanitized.
6. Check `.env.example` contains placeholders only.
7. Review scripts for embedded credentials, local paths, destructive commands, or environment-specific data.
8. Review historical commits for credentials. If found, stop; do not rewrite history or force-push without explicit approval. Rotate exposed credentials through the proper provider process.

## Git safety
- Do not use `git reset --hard`, `git clean`, broad restore, or force-push.
- Do not use `git add -A` blindly.
- Preserve modified and untracked user work.
- Do not stage ZIP backups, duplicate candidate trees, local data, or accidental shell artifacts.
- Reconcile local and remote histories without overwriting README or handoff commits.

## Verification limits
A static scan is not proof that a repository is secret-free. A clean new commit does not remove a secret from previous commits. A public repository should be treated as permanently disclosed if a credential has ever been pushed.
