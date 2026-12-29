-- Nexora Documents lifecycle: durable uploads, atomic metadata transitions,
-- serialized versioning, and retryable Storage cleanup.
-- Apply only after reviewing the matching source/worker bundle.

begin;

-- Hosted Supabase supports these extensions. pg_net is installed into the
-- extensions schema; its request objects live in the separate `net` schema.
create schema if not exists extensions;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Keep pg_net's request queue and response objects away from application roles.
-- The scheduled job is created by postgres and executes as postgres.
revoke usage on schema net from public, anon, authenticated, service_role;
revoke all privileges on all tables in schema net
  from public, anon, authenticated, service_role;
revoke all privileges on all sequences in schema net
  from public, anon, authenticated, service_role;
revoke all privileges on all functions in schema net
  from public, anon, authenticated, service_role;

alter table public.documents
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_operation_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'documents_deletion_marker_pair_check'
      and conrelid = 'public.documents'::regclass
  ) then
    alter table public.documents
      add constraint documents_deletion_marker_pair_check
      check ((deletion_requested_at is null) = (deletion_operation_id is null));
  end if;
end;
$$;

create index if not exists documents_org_pending_deletion_idx
  on public.documents (organization_id, deletion_requested_at)
  where deletion_requested_at is not null;

-- Deliberately no foreign keys to organizations/documents: jobs must survive
-- document deletion and organization cascades so Storage objects can be removed.
create table if not exists public.document_operations (
  id uuid primary key,
  organization_id uuid not null,
  document_id uuid not null,
  operation_type text not null
    check (operation_type in ('create_upload', 'new_version', 'delete_document')),
  status text not null
    check (status in ('uploading', 'cleanup_pending', 'processing', 'completed')),
  storage_paths text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  file_name text,
  mime_type text,
  size_bytes bigint,
  created_by uuid references auth.users(id) on delete set null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  available_at timestamptz not null default now(),
  upload_expires_at timestamptz,
  lease_token uuid,
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  check (
    (operation_type = 'delete_document' and status <> 'uploading')
    or operation_type in ('create_upload', 'new_version')
  )
);

create index if not exists document_operations_claim_idx
  on public.document_operations (status, available_at, created_at);

create index if not exists document_operations_completed_retention_idx
  on public.document_operations (completed_at)
  where status = 'completed';

create index if not exists document_operations_upload_expiry_idx
  on public.document_operations (upload_expires_at)
  where status = 'uploading';

create index if not exists document_operations_lease_expiry_idx
  on public.document_operations (lease_expires_at)
  where status = 'processing';

create unique index if not exists document_operations_one_active_delete_idx
  on public.document_operations (organization_id, document_id)
  where operation_type = 'delete_document' and status <> 'completed';

-- Reserve one Storage path per live upload operation. This closes a direct-RPC
-- path-aliasing hole: a caller cannot register an existing document/version
-- object for cleanup by creating a second upload operation that reuses its path.
create unique index if not exists document_operations_active_upload_path_idx
  on public.document_operations ((storage_paths[1]))
  where operation_type in ('create_upload', 'new_version')
    and status <> 'completed';

create unique index if not exists document_operations_active_create_document_idx
  on public.document_operations (organization_id, document_id)
  where operation_type = 'create_upload' and status <> 'completed';

alter table public.document_operations enable row level security;
revoke all privileges on table public.document_operations
  from public, anon, authenticated, service_role;

comment on table public.document_operations is
  'Private durable journal for document uploads, version uploads, and deferred Storage deletion. Access only through narrowly scoped SECURITY DEFINER RPCs.';
comment on column public.documents.deletion_requested_at is
  'Non-null while Storage cleanup is pending; pending documents are hidden from normal reads/downloads.';
comment on column public.documents.deletion_operation_id is
  'Identifies the durable cleanup operation responsible for this pending deletion.';

create or replace function public.normalize_document_metadata(p_metadata jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text;
  v_description text;
  v_folder text;
  v_category text;
  v_tags text[];
  v_customer_id uuid;
  v_task_id uuid;
begin
  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object' then
    raise exception 'Document metadata must be an object.' using errcode = '22023';
  end if;

  v_name := btrim(coalesce(p_metadata ->> 'display_name', ''));
  v_description := btrim(coalesce(p_metadata ->> 'description', ''));
  v_folder := coalesce(nullif(btrim(p_metadata ->> 'folder'), ''), 'General');
  v_category := btrim(coalesce(p_metadata ->> 'category', ''));

  if char_length(v_name) not between 1 and 180 then
    raise exception 'Document name must contain 1 to 180 characters.' using errcode = '22023';
  end if;
  if char_length(v_description) > 10000 then
    raise exception 'Document description is too long.' using errcode = '22023';
  end if;
  if char_length(v_folder) not between 1 and 120 then
    raise exception 'Document folder must contain 1 to 120 characters.' using errcode = '22023';
  end if;
  if char_length(v_category) not between 1 and 50 then
    raise exception 'Document category must contain 1 to 50 characters.' using errcode = '22023';
  end if;

  if p_metadata ? 'tags' and jsonb_typeof(p_metadata -> 'tags') <> 'array' then
    raise exception 'Document tags must be an array.' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_metadata -> 'tags', '[]'::jsonb)) > 30 then
    raise exception 'A document can have at most 30 tags.' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_metadata -> 'tags', '[]'::jsonb)) as tag(value)
    where jsonb_typeof(tag.value) <> 'string'
       or char_length(btrim(tag.value #>> '{}')) not between 1 and 60
  ) then
    raise exception 'Each document tag must contain 1 to 60 characters.' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct btrim(tag_value) order by btrim(tag_value)), array[]::text[])
    into v_tags
  from jsonb_array_elements_text(coalesce(p_metadata -> 'tags', '[]'::jsonb)) as tags(tag_value);

  v_customer_id := nullif(p_metadata ->> 'customer_id', '')::uuid;
  v_task_id := nullif(p_metadata ->> 'task_id', '')::uuid;

  return jsonb_build_object(
    'display_name', v_name,
    'description', nullif(v_description, ''),
    'folder', v_folder,
    'category', v_category,
    'tags', to_jsonb(v_tags),
    'customer_id', v_customer_id,
    'task_id', v_task_id
  );
end;
$$;

create or replace function public.valid_document_storage_path(
  p_organization_id uuid,
  p_document_id uuid,
  p_storage_path text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_storage_path is not null
    and char_length(p_storage_path) <= 512
    and cardinality(string_to_array(p_storage_path, '/')) = 3
    and split_part(p_storage_path, '/', 1) = p_organization_id::text
    and split_part(p_storage_path, '/', 2) = p_document_id::text
    and split_part(p_storage_path, '/', 3) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-.+$';
$$;

create or replace function public.begin_document_upload(
  p_operation_id uuid,
  p_organization_id uuid,
  p_document_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint,
  p_metadata jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_metadata jsonb;
  v_existing public.document_operations%rowtype;
begin
  if v_actor_id is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;
  if not public.is_org_member(p_organization_id) then
    raise exception 'Organization membership required.' using errcode = '42501';
  end if;
  if p_operation_id is null or p_document_id is null then
    raise exception 'Operation and document IDs are required.' using errcode = '22023';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 26214400 then
    raise exception 'Documents must be between 1 byte and 25 MiB.' using errcode = '22023';
  end if;
  if p_file_name is null or char_length(p_file_name) not between 1 and 255
     or position('/' in p_file_name) > 0 or position(chr(92) in p_file_name) > 0
     or p_file_name ~ '[[:cntrl:]]' then
    raise exception 'Invalid document file name.' using errcode = '22023';
  end if;
  if p_mime_type is null or char_length(p_mime_type) not between 1 and 255 then
    raise exception 'Invalid document MIME type.' using errcode = '22023';
  end if;
  if not public.valid_document_storage_path(p_organization_id, p_document_id, p_storage_path) then
    raise exception 'Invalid organization/document storage path.' using errcode = '22023';
  end if;

  v_metadata := public.normalize_document_metadata(p_metadata);

  if exists (
    select 1 from public.documents d
    where d.organization_id = p_organization_id and d.id = p_document_id
  ) or exists (
    select 1 from public.document_operations o
    where o.organization_id = p_organization_id
      and o.document_id = p_document_id
      and o.operation_type = 'create_upload'
      and o.status <> 'completed'
  ) then
    raise exception 'Document ID is already in use by an existing document or upload.'
      using errcode = '23505';
  end if;

  if exists (
    select 1 from public.documents d where d.storage_path = p_storage_path
    union all
    select 1 from public.document_versions v where v.storage_path = p_storage_path
    union all
    select 1 from storage.objects so
      where so.bucket_id = 'nexora-documents' and so.name = p_storage_path
    union all
    select 1 from public.document_operations o
      where o.storage_paths @> array[p_storage_path]::text[]
        and o.status <> 'completed'
  ) then
    raise exception 'Storage path is already reserved or in use.' using errcode = '23505';
  end if;

  insert into public.document_operations (
    id, organization_id, document_id, operation_type, status,
    storage_paths, metadata, file_name, mime_type, size_bytes,
    created_by, upload_expires_at
  ) values (
    p_operation_id, p_organization_id, p_document_id, 'create_upload', 'uploading',
    array[p_storage_path], v_metadata, p_file_name, p_mime_type, p_size_bytes,
    v_actor_id, now() + interval '2 hours'
  );

  return p_operation_id;
exception
  when unique_violation then
    select * into v_existing
    from public.document_operations o
    where o.id = p_operation_id;
    if found
       and v_existing.created_by = v_actor_id
       and v_existing.organization_id = p_organization_id
       and v_existing.document_id = p_document_id
       and v_existing.operation_type = 'create_upload'
       and v_existing.storage_paths = array[p_storage_path]
       and v_existing.status = 'uploading' then
      return p_operation_id;
    end if;
    raise;
end;
$$;

create or replace function public.begin_document_version_upload(
  p_operation_id uuid,
  p_organization_id uuid,
  p_document_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_existing public.document_operations%rowtype;
begin
  if v_actor_id is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;
  if not public.is_org_member(p_organization_id) then
    raise exception 'Organization membership required.' using errcode = '42501';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 26214400 then
    raise exception 'Documents must be between 1 byte and 25 MiB.' using errcode = '22023';
  end if;
  if p_file_name is null or char_length(p_file_name) not between 1 and 255
     or position('/' in p_file_name) > 0 or position(chr(92) in p_file_name) > 0
     or p_file_name ~ '[[:cntrl:]]' then
    raise exception 'Invalid document file name.' using errcode = '22023';
  end if;
  if p_mime_type is null or char_length(p_mime_type) not between 1 and 255 then
    raise exception 'Invalid document MIME type.' using errcode = '22023';
  end if;
  if not public.valid_document_storage_path(p_organization_id, p_document_id, p_storage_path) then
    raise exception 'Invalid organization/document storage path.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.documents d
    where d.organization_id = p_organization_id
      and d.id = p_document_id
      and d.deletion_requested_at is null
  ) then
    raise exception 'Active document was not found in this workspace.' using errcode = 'P0002';
  end if;

  -- Never allow an upload intent to alias the current file, a previous version,
  -- an existing orphaned Storage object, or another in-flight upload path.
  if exists (
    select 1 from public.documents d where d.storage_path = p_storage_path
    union all
    select 1 from public.document_versions v where v.storage_path = p_storage_path
    union all
    select 1 from storage.objects so
      where so.bucket_id = 'nexora-documents' and so.name = p_storage_path
    union all
    select 1 from public.document_operations o
      where o.storage_paths @> array[p_storage_path]::text[]
        and o.status <> 'completed'
  ) then
    raise exception 'Storage path is already reserved or in use.' using errcode = '23505';
  end if;

  insert into public.document_operations (
    id, organization_id, document_id, operation_type, status,
    storage_paths, file_name, mime_type, size_bytes,
    created_by, upload_expires_at
  ) values (
    p_operation_id, p_organization_id, p_document_id, 'new_version', 'uploading',
    array[p_storage_path], p_file_name, p_mime_type, p_size_bytes,
    v_actor_id, now() + interval '2 hours'
  );

  return p_operation_id;
exception
  when unique_violation then
    select * into v_existing
    from public.document_operations o
    where o.id = p_operation_id;
    if found
       and v_existing.created_by = v_actor_id
       and v_existing.organization_id = p_organization_id
       and v_existing.document_id = p_document_id
       and v_existing.operation_type = 'new_version'
       and v_existing.storage_paths = array[p_storage_path]
       and v_existing.status = 'uploading' then
      return p_operation_id;
    end if;
    raise;
end;
$$;

create or replace function public.abandon_document_upload(
  p_operation_id uuid,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
begin
  if v_actor_id is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  update public.document_operations o
  set status = 'cleanup_pending',
      available_at = now(),
      upload_expires_at = null,
      last_error = left(coalesce(p_error, 'Upload did not complete.'), 1000),
      updated_at = now()
  where o.id = p_operation_id
    and o.created_by = v_actor_id
    and o.operation_type in ('create_upload', 'new_version')
    and o.status = 'uploading';

  return found;
end;
$$;

create or replace function public.complete_document_upload(p_operation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_operation public.document_operations%rowtype;
  v_metadata jsonb;
begin
  if v_actor_id is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  select * into v_operation
  from public.document_operations o
  where o.id = p_operation_id
  for update;

  if not found or v_operation.created_by is distinct from v_actor_id
     or v_operation.operation_type <> 'create_upload' then
    raise exception 'Upload operation was not found.' using errcode = 'P0002';
  end if;
  if v_operation.status = 'completed' then
    return;
  end if;
  if v_operation.status <> 'uploading' or v_operation.upload_expires_at <= now() then
    raise exception 'Upload operation is no longer active.' using errcode = '55000';
  end if;
  if not public.is_org_member(v_operation.organization_id) then
    raise exception 'Organization membership is no longer active.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from storage.objects so
    where so.bucket_id = 'nexora-documents'
      and so.name = v_operation.storage_paths[1]
  ) then
    raise exception 'Uploaded Storage object was not found.' using errcode = 'P0002';
  end if;

  v_metadata := public.normalize_document_metadata(v_operation.metadata);

  insert into public.documents (
    id, organization_id, customer_id, task_id,
    display_name, description, folder, category, tags,
    file_name, storage_path, mime_type, size_bytes, uploaded_by
  ) values (
    v_operation.document_id,
    v_operation.organization_id,
    nullif(v_metadata ->> 'customer_id', '')::uuid,
    nullif(v_metadata ->> 'task_id', '')::uuid,
    v_metadata ->> 'display_name',
    nullif(v_metadata ->> 'description', ''),
    v_metadata ->> 'folder',
    v_metadata ->> 'category',
    array(select jsonb_array_elements_text(v_metadata -> 'tags')),
    v_operation.file_name,
    v_operation.storage_paths[1],
    v_operation.mime_type,
    v_operation.size_bytes,
    v_actor_id
  );

  insert into public.activity_events (
    organization_id, actor_id, entity_type, entity_id, action, metadata
  ) values (
    v_operation.organization_id, v_actor_id, 'document', v_operation.document_id,
    'document_uploaded',
    jsonb_build_object('detail', 'Uploaded ' || v_operation.file_name || '.')
  );

  update public.document_operations o
  set status = 'completed',
      storage_paths = '{}',
      metadata = '{}'::jsonb,
      file_name = null,
      mime_type = null,
      size_bytes = null,
      completed_at = now(),
      updated_at = now(),
      last_error = null
  where o.id = p_operation_id;
end;
$$;

create or replace function public.complete_document_version_upload(p_operation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_operation public.document_operations%rowtype;
  v_document public.documents%rowtype;
  v_next_version integer;
begin
  if v_actor_id is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  select * into v_operation
  from public.document_operations o
  where o.id = p_operation_id
  for update;

  if not found or v_operation.created_by is distinct from v_actor_id
     or v_operation.operation_type <> 'new_version' then
    raise exception 'Version upload operation was not found.' using errcode = 'P0002';
  end if;
  if v_operation.status = 'completed' then
    return;
  end if;
  if v_operation.status <> 'uploading' or v_operation.upload_expires_at <= now() then
    raise exception 'Version upload operation is no longer active.' using errcode = '55000';
  end if;
  if not public.is_org_member(v_operation.organization_id) then
    raise exception 'Organization membership is no longer active.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from storage.objects so
    where so.bucket_id = 'nexora-documents'
      and so.name = v_operation.storage_paths[1]
  ) then
    raise exception 'Uploaded version object was not found.' using errcode = 'P0002';
  end if;

  select * into v_document
  from public.documents d
  where d.organization_id = v_operation.organization_id
    and d.id = v_operation.document_id
    and d.deletion_requested_at is null
  for update;

  if not found then
    raise exception 'Active document was not found in this workspace.' using errcode = 'P0002';
  end if;

  select coalesce(max(v.version_number), 0) + 1 into v_next_version
  from public.document_versions v
  where v.organization_id = v_operation.organization_id
    and v.document_id = v_operation.document_id;

  insert into public.document_versions (
    organization_id, document_id, version_number,
    storage_path, file_name, mime_type, size_bytes, uploaded_by
  ) values (
    v_document.organization_id, v_document.id, v_next_version,
    v_document.storage_path, v_document.file_name, v_document.mime_type,
    v_document.size_bytes, v_document.uploaded_by
  );

  update public.documents d
  set storage_path = v_operation.storage_paths[1],
      file_name = v_operation.file_name,
      mime_type = v_operation.mime_type,
      size_bytes = v_operation.size_bytes,
      uploaded_by = v_actor_id,
      updated_at = now()
  where d.organization_id = v_operation.organization_id
    and d.id = v_operation.document_id;

  insert into public.activity_events (
    organization_id, actor_id, entity_type, entity_id, action, metadata
  ) values (
    v_operation.organization_id, v_actor_id, 'document', v_operation.document_id,
    'document_version_added',
    jsonb_build_object('detail', 'Uploaded a new version: ' || v_operation.file_name || '.')
  );

  update public.document_operations o
  set status = 'completed',
      storage_paths = '{}',
      completed_at = now(),
      updated_at = now(),
      last_error = null
  where o.id = p_operation_id;
end;
$$;

create or replace function public.update_document_metadata(
  p_organization_id uuid,
  p_document_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_metadata jsonb;
begin
  if v_actor_id is null or not public.is_org_member(p_organization_id) then
    raise exception 'Authenticated organization membership required.' using errcode = '42501';
  end if;
  v_metadata := public.normalize_document_metadata(p_metadata);

  perform 1 from public.documents d
  where d.organization_id = p_organization_id
    and d.id = p_document_id
    and d.deletion_requested_at is null
  for update;
  if not found then
    raise exception 'Active document was not found in this workspace.' using errcode = 'P0002';
  end if;

  update public.documents d
  set display_name = v_metadata ->> 'display_name',
      description = nullif(v_metadata ->> 'description', ''),
      folder = v_metadata ->> 'folder',
      category = v_metadata ->> 'category',
      tags = array(select jsonb_array_elements_text(v_metadata -> 'tags')),
      customer_id = nullif(v_metadata ->> 'customer_id', '')::uuid,
      task_id = nullif(v_metadata ->> 'task_id', '')::uuid,
      updated_at = now()
  where d.organization_id = p_organization_id and d.id = p_document_id;

  insert into public.activity_events (
    organization_id, actor_id, entity_type, entity_id, action, metadata
  ) values (
    p_organization_id, v_actor_id, 'document', p_document_id,
    'document_updated', jsonb_build_object('detail', 'Document details were updated.')
  );
end;
$$;

create or replace function public.set_document_archived(
  p_organization_id uuid,
  p_document_id uuid,
  p_archived boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
begin
  if v_actor_id is null or not public.is_org_member(p_organization_id) then
    raise exception 'Authenticated organization membership required.' using errcode = '42501';
  end if;
  if p_archived is null then
    raise exception 'Archive state is required.' using errcode = '22023';
  end if;

  perform 1 from public.documents d
  where d.organization_id = p_organization_id
    and d.id = p_document_id
    and d.deletion_requested_at is null
  for update;
  if not found then
    raise exception 'Active document was not found in this workspace.' using errcode = 'P0002';
  end if;

  update public.documents d
  set archived_at = case when p_archived then now() else null end,
      updated_at = now()
  where d.organization_id = p_organization_id and d.id = p_document_id;

  insert into public.activity_events (
    organization_id, actor_id, entity_type, entity_id, action, metadata
  ) values (
    p_organization_id, v_actor_id, 'document', p_document_id,
    case when p_archived then 'document_archived' else 'document_restored' end,
    jsonb_build_object(
      'detail',
      case when p_archived then 'Document archived.' else 'Document restored to the active library.' end
    )
  );
end;
$$;

create or replace function public.request_document_deletion(
  p_operation_id uuid,
  p_organization_id uuid,
  p_document_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_document public.documents%rowtype;
  v_paths text[];
  v_operation_id uuid;
begin
  if v_actor_id is null or not public.is_org_member(p_organization_id) then
    raise exception 'Authenticated organization membership required.' using errcode = '42501';
  end if;

  select * into v_document
  from public.documents d
  where d.organization_id = p_organization_id and d.id = p_document_id
  for update;

  if not found then
    raise exception 'Document was not found in this workspace.' using errcode = 'P0002';
  end if;

  if v_document.deletion_operation_id is not null then
    return v_document.deletion_operation_id;
  end if;

  select array_agg(paths.path order by paths.path) into v_paths
  from (
    select v_document.storage_path as path
    union
    select dv.storage_path
    from public.document_versions dv
    where dv.organization_id = p_organization_id
      and dv.document_id = p_document_id
  ) as paths;

  v_operation_id := coalesce(p_operation_id, gen_random_uuid());

  insert into public.document_operations (
    id, organization_id, document_id, operation_type, status,
    storage_paths, created_by, available_at
  ) values (
    v_operation_id, p_organization_id, p_document_id, 'delete_document', 'cleanup_pending',
    coalesce(v_paths, array[]::text[]), v_actor_id, now()
  );

  update public.documents d
  set deletion_requested_at = now(),
      deletion_operation_id = v_operation_id,
      updated_at = now()
  where d.organization_id = p_organization_id and d.id = p_document_id;

  insert into public.activity_events (
    organization_id, actor_id, entity_type, entity_id, action, metadata
  ) values (
    p_organization_id, v_actor_id, 'document', p_document_id,
    'document_deletion_requested',
    jsonb_build_object('detail', 'Document deletion was queued for secure Storage cleanup.')
  );

  return v_operation_id;
end;
$$;

create or replace function public.claim_document_cleanup_operations(p_limit integer default 10)
returns table (
  operation_id uuid,
  operation_type text,
  organization_id uuid,
  document_id uuid,
  lease_token uuid,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Keep completed journal records for 90 days, then prune in bounded batches.
  delete from public.document_operations o
  where o.id in (
    select expired.id
    from public.document_operations expired
    where expired.status = 'completed'
      and expired.completed_at < now() - interval '90 days'
    order by expired.completed_at
    limit 250
    for update skip locked
  );

  return query
  with candidates as (
    select o.id
    from public.document_operations o
    where (
      (o.status = 'cleanup_pending' and o.available_at <= now())
      or (o.status = 'uploading' and o.upload_expires_at <= now())
      or (o.status = 'processing' and o.lease_expires_at <= now())
    )
    order by o.available_at, o.created_at
    limit least(greatest(coalesce(p_limit, 10), 1), 25)
    for update skip locked
  ), claimed as (
    update public.document_operations o
    set status = 'processing',
        lease_token = gen_random_uuid(),
        lease_expires_at = now() + interval '5 minutes',
        attempt_count = o.attempt_count + 1,
        updated_at = now()
    from candidates c
    where o.id = c.id
    returning o.id, o.operation_type, o.organization_id, o.document_id,
              o.lease_token, o.attempt_count
  )
  select claimed.id, claimed.operation_type, claimed.organization_id,
         claimed.document_id, claimed.lease_token, claimed.attempt_count
  from claimed;
end;
$$;

create or replace function public.document_cleanup_storage_paths(
  p_operation_id uuid,
  p_lease_token uuid
)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paths text[];
begin
  perform 1
  from public.document_operations op
  where op.id = p_operation_id
    and op.status = 'processing'
    and op.lease_token = p_lease_token
  for update;
  if not found then
    raise exception 'Cleanup operation lease is no longer valid.' using errcode = '55000';
  end if;

  select coalesce(array_agg(o.name order by o.name), array[]::text[])
    into v_paths
  from public.document_operations op
  join storage.objects o
    on o.bucket_id = 'nexora-documents'
   and o.name = any(op.storage_paths)
  where op.id = p_operation_id;

  return v_paths;
end;
$$;

create or replace function public.complete_document_cleanup_operation(
  p_operation_id uuid,
  p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operation public.document_operations%rowtype;
begin
  select * into v_operation
  from public.document_operations o
  where o.id = p_operation_id
    and o.status = 'processing'
    and o.lease_token = p_lease_token
  for update;

  if not found then
    raise exception 'Cleanup operation lease is no longer valid.' using errcode = '55000';
  end if;

  if exists (
    select 1 from storage.objects so
    where so.bucket_id = 'nexora-documents'
      and so.name = any(v_operation.storage_paths)
  ) then
    raise exception 'Storage cleanup is incomplete; referenced objects still exist.' using errcode = '55000';
  end if;

  if v_operation.operation_type = 'delete_document' then
    delete from public.documents d
    where d.organization_id = v_operation.organization_id
      and d.id = v_operation.document_id
      and d.deletion_operation_id = v_operation.id;

    if exists (
      select 1 from public.organizations org
      where org.id = v_operation.organization_id
    ) then
      insert into public.activity_events (
        organization_id, actor_id, entity_type, entity_id, action, metadata
      ) values (
        v_operation.organization_id, v_operation.created_by, 'document', v_operation.document_id,
        'document_deleted',
        jsonb_build_object('detail', 'Document and stored versions were permanently deleted.')
      );
    end if;
  end if;

  update public.document_operations o
  set status = 'completed',
      storage_paths = '{}',
      metadata = '{}'::jsonb,
      file_name = null,
      mime_type = null,
      size_bytes = null,
      lease_token = null,
      lease_expires_at = null,
      completed_at = now(),
      updated_at = now(),
      last_error = null
  where o.id = p_operation_id;

  return true;
end;
$$;

create or replace function public.fail_document_cleanup_operation(
  p_operation_id uuid,
  p_lease_token uuid,
  p_error text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.document_operations o
  set status = 'cleanup_pending',
      available_at = now() + make_interval(
        secs => least(21600, 30 * power(2::numeric, least(o.attempt_count, 10))::integer)
      ),
      lease_token = null,
      lease_expires_at = null,
      last_error = left(coalesce(p_error, 'Unknown Storage cleanup failure.'), 1000),
      updated_at = now()
  where o.id = p_operation_id
    and o.status = 'processing'
    and o.lease_token = p_lease_token;

  return found;
end;
$$;

-- If an administrator or organization cascade deletes a document outside the
-- normal request path, preserve its Storage paths in the same transaction.
create or replace function public.enqueue_document_cleanup_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paths text[];
begin
  if old.deletion_operation_id is not null then
    return old;
  end if;

  select array_agg(paths.path order by paths.path) into v_paths
  from (
    select old.storage_path as path
    union
    select dv.storage_path
    from public.document_versions dv
    where dv.organization_id = old.organization_id
      and dv.document_id = old.id
  ) as paths;

  insert into public.document_operations (
    id, organization_id, document_id, operation_type, status,
    storage_paths, created_by, available_at
  ) values (
    gen_random_uuid(), old.organization_id, old.id, 'delete_document', 'cleanup_pending',
    coalesce(v_paths, array[]::text[]), auth.uid(), now()
  );

  return old;
end;
$$;

drop trigger if exists enqueue_document_cleanup_before_delete on public.documents;
create trigger enqueue_document_cleanup_before_delete
before delete on public.documents
for each row execute function public.enqueue_document_cleanup_before_delete();

-- Storage reads are limited to objects referenced by active document metadata.
create or replace function public.can_read_document_object(
  p_bucket_id text,
  p_object_name text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_bucket_id = 'nexora-documents'
    and (
      exists (
        select 1
        from public.documents d
        where d.storage_path = p_object_name
          and d.deletion_requested_at is null
          and public.is_org_member(d.organization_id)
      )
      or exists (
        select 1
        from public.document_versions v
        join public.documents d
          on d.organization_id = v.organization_id
         and d.id = v.document_id
        where v.storage_path = p_object_name
          and d.deletion_requested_at is null
          and public.is_org_member(d.organization_id)
      )
    );
$$;

-- Upload is allowed only for an exact path registered by a live operation
-- created by the authenticated organization member.
create or replace function public.can_upload_document_object(
  p_bucket_id text,
  p_object_name text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_bucket_id = 'nexora-documents'
    and exists (
      select 1
      from public.document_operations op
      where op.operation_type in ('create_upload', 'new_version')
        and op.status = 'uploading'
        and op.upload_expires_at > now()
        and op.created_by = (select auth.uid())
        and op.storage_paths @> array[p_object_name]::text[]
        and op.organization_id::text = split_part(p_object_name, '/', 1)
        and op.document_id::text = split_part(p_object_name, '/', 2)
        and public.is_org_member(op.organization_id)
    );
$$;

-- Replace broad tenant CRUD with read-only direct access. All document writes
-- now go through the checked, atomic SECURITY DEFINER transition functions.
revoke all privileges on table public.documents, public.document_versions
  from public, anon, authenticated, service_role;
grant select on table public.documents, public.document_versions to authenticated;
-- The Edge Function calls only the explicitly granted worker RPCs in public.
grant usage on schema public to service_role;

drop policy if exists organization_member_access on public.documents;
drop policy if exists documents_read_member on public.documents;
create policy documents_read_member
  on public.documents for select to authenticated
  using (public.is_org_member(organization_id) and deletion_requested_at is null);

drop policy if exists organization_member_access on public.document_versions;
drop policy if exists document_versions_read_member on public.document_versions;
create policy document_versions_read_member
  on public.document_versions for select to authenticated
  using (
    public.is_org_member(organization_id)
    and exists (
      select 1 from public.documents d
      where d.organization_id = document_versions.organization_id
        and d.id = document_versions.document_id
        and d.deletion_requested_at is null
    )
  );

-- Replace broad Storage object policies. Authenticated users cannot update or
-- delete Storage objects directly; the secret-authenticated worker uses the
-- Storage API with its privileged server client.
drop policy if exists nexora_documents_read_member on storage.objects;
drop policy if exists nexora_documents_upload_member on storage.objects;
drop policy if exists nexora_documents_update_member on storage.objects;
drop policy if exists nexora_documents_delete_member on storage.objects;
drop policy if exists nexora_documents_read_linked on storage.objects;
drop policy if exists nexora_documents_upload_registered on storage.objects;

create policy nexora_documents_read_linked
  on storage.objects for select to authenticated
  using (
    bucket_id = 'nexora-documents'
    and public.can_read_document_object(bucket_id, name)
  );

create policy nexora_documents_upload_registered
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'nexora-documents'
    and public.can_upload_document_object(bucket_id, name)
  );

-- Lock down all helper/transition RPCs, then grant only their intended callers.
revoke all on function public.normalize_document_metadata(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.valid_document_storage_path(uuid, uuid, text)
  from public, anon, authenticated, service_role;

revoke all on function public.begin_document_upload(uuid, uuid, uuid, text, text, text, bigint, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.begin_document_version_upload(uuid, uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated, service_role;
revoke all on function public.abandon_document_upload(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.complete_document_upload(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.complete_document_version_upload(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.update_document_metadata(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.set_document_archived(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.request_document_deletion(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

revoke all on function public.claim_document_cleanup_operations(integer)
  from public, anon, authenticated, service_role;
revoke all on function public.document_cleanup_storage_paths(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.complete_document_cleanup_operation(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.fail_document_cleanup_operation(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.can_read_document_object(text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.can_upload_document_object(text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.enqueue_document_cleanup_before_delete()
  from public, anon, authenticated, service_role;

grant execute on function public.begin_document_upload(uuid, uuid, uuid, text, text, text, bigint, jsonb)
  to authenticated;
grant execute on function public.begin_document_version_upload(uuid, uuid, uuid, text, text, text, bigint)
  to authenticated;
grant execute on function public.abandon_document_upload(uuid, text)
  to authenticated;
grant execute on function public.complete_document_upload(uuid)
  to authenticated;
grant execute on function public.complete_document_version_upload(uuid)
  to authenticated;
grant execute on function public.update_document_metadata(uuid, uuid, jsonb)
  to authenticated;
grant execute on function public.set_document_archived(uuid, uuid, boolean)
  to authenticated;
grant execute on function public.request_document_deletion(uuid, uuid, uuid)
  to authenticated;
grant execute on function public.can_read_document_object(text, text)
  to authenticated;
grant execute on function public.can_upload_document_object(text, text)
  to authenticated;

grant execute on function public.claim_document_cleanup_operations(integer)
  to service_role;
grant execute on function public.document_cleanup_storage_paths(uuid, uuid)
  to service_role;
grant execute on function public.complete_document_cleanup_operation(uuid, uuid)
  to service_role;
grant execute on function public.fail_document_cleanup_operation(uuid, uuid, text)
  to service_role;

commit;
