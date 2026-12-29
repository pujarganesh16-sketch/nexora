# Nexora Documents lifecycle bundle

This bundle replaces the non-atomic Documents write paths with database-owned transitions and a durable Storage cleanup worker.

## What changes

- **Upload intent:** each upload first registers its exact Storage object path in a private `document_operations` row. Storage INSERT policy allows only that caller/path while the operation is live.
- **Atomic create/version:** the metadata row and activity event are committed in one PostgreSQL transaction after Storage upload. Version allocation locks the parent document row, so concurrent uploads serialize.
- **Atomic edit/archive:** metadata and activity writes move into narrow database RPCs.
- **Deferred delete:** the application records a deletion request and hides the document. Metadata and versions stay intact until the worker removes every current/version object through the Storage API, then a database transaction deletes metadata and records `document_deleted`.
- **Recovery:** failed cleanup is retried with exponential backoff. Expired in-progress upload registrations are claimed and cleaned. Lease tokens prevent an old worker from finalizing another worker's job.
- **Storage scope:** authenticated users can read only objects referenced by active document metadata and upload only pre-registered paths. Unique journal indexes prevent path aliasing and duplicate in-flight create operations. Direct authenticated Storage UPDATE/DELETE policies are removed.
- **Tenant boundaries:** existing composite tenant foreign keys remain. The activity table has no document FK, so document activity survives document deletion.
- **Organization cascades:** a `BEFORE DELETE` trigger journals file paths if an organization/admin cascade removes a document outside the normal deletion path.

## Files installed

- `src/lib/backend/documents.ts`
- `src/lib/backend/documents.service.test.ts`
- `supabase/migrations/202612280003_documents_reliable_lifecycle.sql`
- `supabase/functions/document-cleanup-worker/index.ts`
- `supabase/functions/document-cleanup-worker/worker.ts`
- `supabase/functions/document-cleanup-worker/worker.test.ts`
- `supabase/schedules/document-cleanup-worker.sql`
- `supabase/verify_documents_lifecycle.sql`

The existing `supabase/config.jsonc` already has `verify_jwt: false` for this function. The worker explicitly uses `withSupabase({ auth: "secret" })`; it accepts no user-supplied operation IDs or file paths.

## One coordinated install, validation, and optional deployment

Extract the ZIP somewhere outside the project. From PowerShell, run this **single command**:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Install-NexoraDocumentLifecycle.ps1 -ProjectRoot 'C:\Users\pujar\business-operations-platform' -Deploy
```

The installer:

1. Verifies the expected Nexora project and existing Edge Function configuration.
2. Creates timestamped backups of the existing Documents service, service tests, and worker entrypoint.
3. Installs the eight implementation/verification files listed above, refusing to overwrite the new migration, worker, tests, schedule, or verification SQL if they already exist.
4. Runs the full Vitest suite, TypeScript type-check, Oxlint on changed app files, Deno type-check, Deno worker tests, Deno lint, and production build.
5. With `-Deploy`, checks the hosted migration ledger and requires the CLI dry-run to contain only `202612280003_documents_reliable_lifecycle.sql`.
6. Requires the exact confirmation phrase `DEPLOY NEXORA DOCUMENT LIFECYCLE`, deploys the secret-authenticated Edge Function first, applies the database migration, and prints the final migration ledger.

Omit `-Deploy` to install and validate locally without touching the hosted project. The deploy switch does not configure Vault or create the Cron job.

If a local check or deployment preflight fails, the script stops. Backups and installed files remain for inspection. It does not modify environment files, unrelated source, or Git state. Do not use `git reset`, `git clean`, or discard the existing dirty worktree.

## Secure scheduling (required once after deployment)

The database migration enables hosted `pg_cron` and `pg_net`, and restricts the `net` schema to trusted database administration. `pg_net` is a Supabase beta extension and stores its HTTP request/response queue in unlogged tables. If a queued invocation is lost during a database crash, the next Cron tick re-invokes the worker; the durable operation journal remains in Postgres.

In the Supabase Dashboard for `nexora-dev`, open **Vault / Secrets** and create:

1. `nexora_document_worker_project_url` = `https://knglmezxlekrthwutzcr.supabase.co`
2. `nexora_document_worker_secret` = the project's **default** `sb_secret_...` API key from Settings → API Keys.

Do not use the publishable key, the legacy `service_role` JWT, or a browser environment variable. Never paste the secret into chat or commit it.

Then run `supabase/schedules/document-cleanup-worker.sql` once in the Supabase Dashboard SQL Editor. It validates both Vault entries, replaces any same-named Cron job, and schedules the worker every minute. Its final query displays job metadata only, not the secret.

## Post-deployment verification

Run `supabase/verify_documents_lifecycle.sql` through the read-only Supabase MCP or SQL Editor. It returns only migration/extension status, effective role privileges, RLS policies, worker RPC execution grants, Storage policies, and Cron job metadata. It does not read Vault secret values or document contents.

Expected security model:

- `authenticated` has SELECT only on `documents` and `document_versions`, and no direct access to `document_operations`.
- Document writes are performed through authenticated, tenant-checked RPCs.
- Authenticated Storage access is SELECT for active referenced objects and INSERT for a registered upload path; no direct UPDATE/DELETE policy remains.
- Only `service_role` can execute the worker claim/path/complete/retry RPCs.
- The Cron job `nexora-document-cleanup-worker` is active.

## Constraints and non-goals

- The existing 25 MiB bucket limit is retained and enforced by both Storage and the database RPCs.
- No MIME allowlist is introduced because the existing Documents UI does not define an approved file-type list and the bucket currently has none. The app records the browser-supplied MIME type; this is not malware scanning or content inspection.
- Storage removal is performed through the Supabase Storage API, never by deleting rows directly from `storage.objects`.
- The worker uses the privileged server client only to claim bounded jobs, obtain paths from lease-checked database RPCs, call Storage `remove`, and complete/retry the same leased job.
- This bundle is not installed or deployed by being downloaded. Local installation, automated validation, database migration, Edge Function deployment, Vault configuration, and Cron scheduling occur only when the operator runs the installer and the required Vault setup.
- Local Supabase Edge Runtime testing is not part of the installer because it requires Docker. Deno type-check and worker unit tests are run locally; hosted verification must still be completed after deployment.
