# Nexora backend foundation

This package adds the first real backend layer to the existing React/Vite app:

- Supabase Auth for email/password sign-in and account creation.
- PostgreSQL tables for organizations, customers, tasks, finance, workflows, documents and activity history.
- Row Level Security (RLS) so authenticated users can only access records belonging to organizations where they are members.
- Private Supabase Storage bucket for document files.
- An organization onboarding screen and an organization context for the next integration phase.
- Zod input schemas for customer, task and invoice data.

The current localStorage-based modules are not deleted or migrated by this package. This is intentional: first establish and verify the backend, then migrate each module without losing browser data.

## 1. Install the dependencies

From the project root:

```powershell
npm install @supabase/supabase-js zod
```

## 2. Create a Supabase project

Create a project in the Supabase dashboard. From **Project Settings → API**, copy the Project URL and the publishable key (or legacy anon/public key).

Do not use the `service_role` key in the frontend. It bypasses Row Level Security and must never be exposed in a Vite environment variable.

## 3. Apply the database migration

Open **SQL Editor** in the Supabase dashboard, paste the complete contents of:

`supabase/migrations/202612250001_core_schema.sql`

Run it once. It creates the schema, security functions, row-level policies and private `nexora-documents` storage bucket.

The migration assumes a standard Supabase project with the managed `auth` and `storage` schemas enabled.

## 4. Configure local environment variables

Copy `.env.example` to `.env.local` in the project root, then replace both placeholder values:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
```

Restart the Vite development server after changing environment variables. Ensure `.env.local` is ignored by Git. Never put a service-role key in a `VITE_` variable.

## 5. Copy the source files

Copy the `src` folder in this package into the existing project's `src` folder, preserving the paths. Copy the `supabase` folder into the project root. Merge rather than overwrite if a same-named file already exists.

## 6. Wrap the existing app once

In the existing `src/main.tsx`, import the shell:

```tsx
import { NexoraBackendShell } from "./components/auth/backend-shell";
```

Then wrap the existing `<App />` with it, preserving any existing providers and router. For example, if the current file has a `BrowserRouter`, retain it and wrap only the app:

```tsx
<BrowserRouter>
  <NexoraBackendShell>
    <App />
  </NexoraBackendShell>
</BrowserRouter>
```

Do not create a second React root or a second BrowserRouter. If Supabase environment variables are absent, the shell leaves the current app running as before. Once configured, it requires sign-in and organization setup before showing the app.

## 7. Configure email authentication

In Supabase **Authentication → URL Configuration**, add your local development URL (usually `http://localhost:5173`) to the allowed redirect/site URLs. Keep email confirmation enabled for real users. During development, account creation may require clicking the confirmation link before signing in.

## 8. Document storage convention

The storage bucket is private. Upload paths must follow this structure:

`<organization_id>/<document_id>/<file_name>`

The organization ID must be the first folder. The storage RLS policies use that folder to verify the user's organization membership. Use signed URLs for previews/downloads; do not make the bucket public.

## What is not migrated yet

The existing customer, finance, tasks, workflows and documents screens still use their current repositories until their data access is deliberately switched to Supabase. This package provides the database, authentication, tenant security, organization context and validation foundation; it does not silently replace working local persistence or copy existing local records to the cloud.

After this foundation is installed, the next implementation step is to migrate the Customers repository first, verify multi-user isolation, and then migrate Tasks, Finance, Workflows and Documents in separate tested steps.
