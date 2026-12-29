-- Read-only verification for the Nexora Documents lifecycle deployment.
-- This query returns metadata/counts only. It never reads Vault secret values,
-- document metadata, file contents, or Storage object paths.

select jsonb_pretty(jsonb_build_object(
  'migration', (
    select jsonb_agg(jsonb_build_object('version', version, 'name', name) order by version)
    from supabase_migrations.schema_migrations
    where version = '202612280003'
  ),
  'extensions', (
    select jsonb_agg(jsonb_build_object(
      'name', e.extname,
      'schema', n.nspname,
      'version', e.extversion
    ) order by e.extname)
    from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace
    where e.extname in ('pg_cron', 'pg_net')
  ),
  'tables', (
    select jsonb_agg(jsonb_build_object(
      'name', c.relname,
      'owner', pg_get_userbyid(c.relowner),
      'rls_enabled', c.relrowsecurity,
      'force_rls', c.relforcerowsecurity
    ) order by c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('documents', 'document_versions', 'document_operations')
  ),
  'table_privileges', (
    select jsonb_agg(jsonb_build_object(
      'role', roles.role_name,
      'table', tables.table_name,
      'select', has_table_privilege(roles.role_name, format('public.%I', tables.table_name), 'SELECT'),
      'insert', has_table_privilege(roles.role_name, format('public.%I', tables.table_name), 'INSERT'),
      'update', has_table_privilege(roles.role_name, format('public.%I', tables.table_name), 'UPDATE'),
      'delete', has_table_privilege(roles.role_name, format('public.%I', tables.table_name), 'DELETE'),
      'truncate', has_table_privilege(roles.role_name, format('public.%I', tables.table_name), 'TRUNCATE')
    ) order by roles.role_name, tables.table_name)
    from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
    cross join (values ('documents'), ('document_versions'), ('document_operations')) as tables(table_name)
  ),
  'functions', (
    select jsonb_agg(jsonb_build_object(
      'name', p.proname,
      'arguments', pg_get_function_identity_arguments(p.oid),
      'owner', pg_get_userbyid(p.proowner),
      'security_definer', p.prosecdef,
      'search_path', p.proconfig,
      'authenticated_execute', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      'service_role_execute', has_function_privilege('service_role', p.oid, 'EXECUTE'),
      'anon_execute', has_function_privilege('anon', p.oid, 'EXECUTE')
    ) order by p.proname)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'begin_document_upload',
        'begin_document_version_upload',
        'abandon_document_upload',
        'complete_document_upload',
        'complete_document_version_upload',
        'update_document_metadata',
        'set_document_archived',
        'request_document_deletion',
        'claim_document_cleanup_operations',
        'document_cleanup_storage_paths',
        'complete_document_cleanup_operation',
        'fail_document_cleanup_operation',
        'can_read_document_object',
        'can_upload_document_object'
      )
  ),
  'policies', (
    select jsonb_agg(jsonb_build_object(
      'schema', schemaname,
      'table', tablename,
      'name', policyname,
      'roles', roles,
      'command', cmd,
      'using', qual,
      'with_check', with_check
    ) order by schemaname, tablename, policyname)
    from pg_policies
    where (schemaname = 'public' and tablename in (
      'documents', 'document_versions', 'document_operations'
    ))
    or (schemaname = 'storage' and tablename = 'objects'
      and policyname like 'nexora_documents_%')
  ),
  'document_bucket', (
    select jsonb_agg(jsonb_build_object(
      'id', id,
      'public', public,
      'file_size_limit', file_size_limit,
      'allowed_mime_types', allowed_mime_types
    ))
    from storage.buckets
    where id = 'nexora-documents'
  ),
  'cleanup_cron_job', (
    select jsonb_agg(jsonb_build_object(
      'jobid', jobid,
      'jobname', jobname,
      'schedule', schedule,
      'active', active
    ) order by jobid)
    from cron.job
    where jobname = 'nexora-document-cleanup-worker'
  ),
  'operation_backlog', (
    select jsonb_object_agg(status, total)
    from (
      select status, count(*) as total
      from public.document_operations
      group by status
    ) counts
  ),
  'net_schema_privileges', (
    select jsonb_agg(jsonb_build_object(
      'role', role_name,
      'has_usage', has_schema_privilege(role_name, 'net', 'USAGE'),
      'has_create', has_schema_privilege(role_name, 'net', 'CREATE')
    ) order by role_name)
    from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
  )
)) as document_lifecycle_verification;
