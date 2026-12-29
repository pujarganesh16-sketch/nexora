-- Nexora core backend schema
-- Apply once in Supabase SQL Editor. All operational tables are tenant-scoped
-- and protected by Row Level Security (RLS).

begin;

-- ---------------------------------------------------------------------------
-- Profiles and organizations
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, name)
);

create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index if not exists organization_members_user_id_idx
  on public.organization_members(user_id);

-- SECURITY DEFINER functions deliberately use a fixed empty search_path.
-- They only expose membership/role checks for the currently authenticated user.
create or replace function public.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
  );
$$;

create or replace function public.has_org_role(
  p_organization_id uuid,
  p_allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.role = any (p_allowed_roles)
  );
$$;

-- Storage paths use the first folder as the organization UUID. Comparing text
-- avoids casting a user-supplied storage path to UUID inside an RLS policy.
create or replace function public.is_org_member_folder(p_organization_folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id::text = p_organization_folder
      and m.user_id = auth.uid()
  );
$$;

create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_organization_id uuid;
  v_name text;
begin
  v_user_id := auth.uid();
  v_name := btrim(coalesce(p_name, ''));

  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Organization name must contain 2 to 120 characters.' using errcode = '22023';
  end if;

  insert into public.organizations (name, created_by)
  values (v_name, v_user_id)
  returning id into v_organization_id;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_organization_id, v_user_id, 'owner');

  return v_organization_id;
end;
$$;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Customers and operations
-- ---------------------------------------------------------------------------

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 180),
  company text,
  email text,
  phone text,
  status text not null default 'prospect'
    check (status in ('prospect', 'active', 'inactive', 'archived')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

create index if not exists customers_org_status_idx
  on public.customers(organization_id, status);
create index if not exists customers_org_name_idx
  on public.customers(organization_id, name);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 240),
  description text,
  status text not null default 'todo'
    check (status in ('todo', 'in_progress', 'blocked', 'done', 'cancelled')),
  priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high', 'urgent')),
  due_date date,
  assigned_to uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint tasks_customer_same_org_fk
    foreign key (organization_id, customer_id)
    references public.customers(organization_id, id)
    on delete set null (customer_id)
);

create index if not exists tasks_org_status_idx
  on public.tasks(organization_id, status);
create index if not exists tasks_org_due_date_idx
  on public.tasks(organization_id, due_date);

-- ---------------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------------

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  invoice_number text not null,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'void')),
  issue_date date not null default current_date,
  due_date date,
  currency char(3) not null default 'INR',
  subtotal numeric(14,2) not null default 0 check (subtotal >= 0),
  tax_amount numeric(14,2) not null default 0 check (tax_amount >= 0),
  total numeric(14,2) not null default 0 check (total >= 0),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, invoice_number),
  constraint invoices_customer_same_org_fk
    foreign key (organization_id, customer_id)
    references public.customers(organization_id, id)
    on delete restrict
);

create index if not exists invoices_org_status_idx
  on public.invoices(organization_id, status);
create index if not exists invoices_org_due_date_idx
  on public.invoices(organization_id, due_date);

create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid not null,
  description text not null check (char_length(btrim(description)) between 1 and 500),
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  line_total numeric(14,2) generated always as (round(quantity * unit_price, 2)) stored,
  created_at timestamptz not null default now(),
  constraint invoice_items_invoice_same_org_fk
    foreign key (organization_id, invoice_id)
    references public.invoices(organization_id, id)
    on delete cascade
);

create index if not exists invoice_items_invoice_idx
  on public.invoice_items(organization_id, invoice_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid not null,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'INR',
  payment_date date not null default current_date,
  method text,
  reference text,
  notes text,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint payments_invoice_same_org_fk
    foreign key (organization_id, invoice_id)
    references public.invoices(organization_id, id)
    on delete cascade
);

create index if not exists payments_invoice_idx
  on public.payments(organization_id, invoice_id, payment_date);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 240),
  category text,
  amount numeric(14,2) not null check (amount >= 0),
  currency char(3) not null default 'INR',
  expense_date date not null default current_date,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'reimbursed')),
  vendor text,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

create index if not exists expenses_org_date_idx
  on public.expenses(organization_id, expense_date desc);

-- ---------------------------------------------------------------------------
-- Workflow automation
-- ---------------------------------------------------------------------------

create table if not exists public.workflows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 180),
  description text,
  enabled boolean not null default false,
  trigger_type text not null,
  trigger_config jsonb not null default '{}'::jsonb,
  conditions jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  workflow_id uuid,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'success', 'failure', 'cancelled')),
  trigger_event jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint workflow_runs_workflow_same_org_fk
    foreign key (organization_id, workflow_id)
    references public.workflows(organization_id, id)
    on delete set null (workflow_id)
);

create index if not exists workflow_runs_org_started_idx
  on public.workflow_runs(organization_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Documents and activity history
-- ---------------------------------------------------------------------------

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid,
  task_id uuid,
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  storage_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  category text,
  description text,
  tags text[] not null default '{}',
  archived_at timestamptz,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint documents_customer_same_org_fk
    foreign key (organization_id, customer_id)
    references public.customers(organization_id, id)
    on delete set null (customer_id),
  constraint documents_task_same_org_fk
    foreign key (organization_id, task_id)
    references public.tasks(organization_id, id)
    on delete set null (task_id)
);

create index if not exists documents_org_created_idx
  on public.documents(organization_id, created_at desc);
create index if not exists documents_org_archived_idx
  on public.documents(organization_id, archived_at);

create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  document_id uuid not null,
  version_number integer not null check (version_number > 0),
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, document_id, version_number),
  constraint document_versions_document_same_org_fk
    foreign key (organization_id, document_id)
    references public.documents(organization_id, id)
    on delete cascade
);

create table if not exists public.activity_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists activity_events_org_created_idx
  on public.activity_events(organization_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Updated-at triggers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'profiles', 'organizations', 'customers', 'tasks', 'invoices',
    'expenses', 'workflows', 'documents'
  ] loop
    execute format('drop trigger if exists set_updated_at on public.%I', v_table);
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      v_table
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;

-- Profiles: users can read their own profile and profiles of fellow members.
drop policy if exists profiles_read_self_or_colleagues on public.profiles;
create policy profiles_read_self_or_colleagues
on public.profiles for select to authenticated
using (
  id = (select auth.uid())
  or exists (
    select 1
    from public.organization_members mine
    join public.organization_members colleague
      on colleague.organization_id = mine.organization_id
    where mine.user_id = (select auth.uid())
      and colleague.user_id = profiles.id
  )
);

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self
on public.profiles for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

-- Organization rows are visible only to members; ownership/admin controls edits.
drop policy if exists organizations_read_member on public.organizations;
create policy organizations_read_member
on public.organizations for select to authenticated
using (public.is_org_member(id));

drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin
on public.organizations for update to authenticated
using (public.has_org_role(id, array['owner', 'admin']))
with check (public.has_org_role(id, array['owner', 'admin']));

drop policy if exists organizations_delete_owner on public.organizations;
create policy organizations_delete_owner
on public.organizations for delete to authenticated
using (public.has_org_role(id, array['owner']));

-- Memberships can be read by members and managed by owners/admins.
drop policy if exists organization_members_read_member on public.organization_members;
create policy organization_members_read_member
on public.organization_members for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists organization_members_manage_admin on public.organization_members;
create policy organization_members_manage_admin
on public.organization_members for all to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin']))
with check (public.has_org_role(organization_id, array['owner', 'admin']));

-- Every operational table is tenant-scoped. Membership grants CRUD access
-- within that tenant; the composite foreign keys prevent cross-tenant links.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'customers', 'tasks', 'invoices', 'invoice_items', 'payments', 'expenses',
    'workflows', 'workflow_runs', 'documents', 'document_versions', 'activity_events'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('drop policy if exists organization_member_access on public.%I', v_table);
    execute format(
      'create policy organization_member_access on public.%I for all to authenticated using (public.is_org_member(organization_id)) with check (public.is_org_member(organization_id))',
      v_table
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (RLS remains the actual row-level security boundary)
-- ---------------------------------------------------------------------------

revoke all on function public.is_org_member(uuid) from public;
revoke all on function public.has_org_role(uuid, text[]) from public;
revoke all on function public.is_org_member_folder(text) from public;
revoke all on function public.create_organization(text) from public;

grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update, delete on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_members to authenticated;
grant select, insert, update, delete on
  public.customers,
  public.tasks,
  public.invoices,
  public.invoice_items,
  public.payments,
  public.expenses,
  public.workflows,
  public.workflow_runs,
  public.documents,
  public.document_versions,
  public.activity_events
  to authenticated;

grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.has_org_role(uuid, text[]) to authenticated;
grant execute on function public.is_org_member_folder(text) to authenticated;
grant execute on function public.create_organization(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Private document storage bucket
-- Store files at: <organization_id>/<document_id>/<file_name>
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values ('nexora-documents', 'nexora-documents', false, 26214400)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit;

drop policy if exists nexora_documents_read_member on storage.objects;
create policy nexora_documents_read_member
on storage.objects for select to authenticated
using (
  bucket_id = 'nexora-documents'
  and public.is_org_member_folder((storage.foldername(name))[1])
);

drop policy if exists nexora_documents_upload_member on storage.objects;
create policy nexora_documents_upload_member
on storage.objects for insert to authenticated
with check (
  bucket_id = 'nexora-documents'
  and public.is_org_member_folder((storage.foldername(name))[1])
);

drop policy if exists nexora_documents_update_member on storage.objects;
create policy nexora_documents_update_member
on storage.objects for update to authenticated
using (
  bucket_id = 'nexora-documents'
  and public.is_org_member_folder((storage.foldername(name))[1])
)
with check (
  bucket_id = 'nexora-documents'
  and public.is_org_member_folder((storage.foldername(name))[1])
);

drop policy if exists nexora_documents_delete_member on storage.objects;
create policy nexora_documents_delete_member
on storage.objects for delete to authenticated
using (
  bucket_id = 'nexora-documents'
  and public.is_org_member_folder((storage.foldername(name))[1])
);

commit;
