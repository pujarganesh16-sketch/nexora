import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import type { OrganizationMembership } from "../../lib/backend/organizations"
import { createOrganization, listMyOrganizations } from "../../lib/backend/organizations"
import { backendConfigured } from "../../lib/backend/client"
import { BackendAuthProvider, useBackendAuth } from "../../lib/backend/auth"
import { CustomersProvider } from "../customers/customers-provider"
import { TasksProvider } from "../tasks/tasks-provider"

function formatBackendError(error: unknown): string {
  if (error instanceof Error) return error.message

  if (typeof error === "object" && error !== null) {
    const value = error as {
      message?: unknown
      details?: unknown
      hint?: unknown
      code?: unknown
    }

    const parts = [
      value.message,
      value.details,
      value.hint,
      typeof value.code === "string" ? `Code: ${value.code}` : null,
    ].filter((part): part is string => typeof part === "string" && part.length > 0)

    if (parts.length > 0) return parts.join(" | ")
  }

  return "Unable to load your workspaces. Check the browser console for details."
}
const ACTIVE_ORGANIZATION_KEY = "nexora.activeOrganizationId"

type OrganizationContextValue = {
  memberships: OrganizationMembership[]
  activeMembership: OrganizationMembership
  selectOrganization: (organizationId: string) => void
  refreshOrganizations: () => Promise<void>
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null)

export function NexoraBackendShell({ children }: { children: ReactNode }) {
  return (
    <BackendAuthProvider>
      <BackendGate>{children}</BackendGate>
    </BackendAuthProvider>
  )
}

function BackendGate({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, passwordRecovery } = useBackendAuth()
  const [membershipState, setMembershipState] = useState<{
    userId: string
    items: OrganizationMembership[]
    error: string | null
  } | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(() =>
    window.localStorage.getItem(ACTIVE_ORGANIZATION_KEY),
  )

  const refreshOrganizations = useCallback(async () => {
    if (!user) return
    const items = await listMyOrganizations()
    setMembershipState({ userId: user.id, items, error: null })
  }, [user])

  const userId = user?.id

  useEffect(() => {
    if (!backendConfigured || !userId) return

    let active = true
    void listMyOrganizations()
      .then((items) => {
        if (active) setMembershipState({ userId, items, error: null })
      })
      .catch((error: unknown) => {
        if (active) {
          setMembershipState({
            userId,
            items: [],
            error: formatBackendError(error),
          })
        }
      })

    return () => {
      active = false
    }
  }, [userId, reloadToken])

  if (!backendConfigured) {
    return (
      <CustomersProvider organizationId={null}>
        <TasksProvider organizationId={null}>{children}</TasksProvider>
      </CustomersProvider>
    )
  }
  if (authLoading) return <LoadingScreen label="Restoring your secure session…" />
  if (passwordRecovery) return <PasswordRecoveryScreen />
  if (!user) return <AuthScreen />

  const currentState = membershipState?.userId === user.id ? membershipState : null
  if (!currentState) return <LoadingScreen label="Loading your workspace…" />
  if (currentState.error) {
    return (
      <MessageScreen
        title="We couldn’t load your workspace"
        message={currentState.error}
        actionLabel="Try again"
        onAction={() => setReloadToken((value) => value + 1)}
      />
    )
  }
  if (currentState.items.length === 0) {
    return <OrganizationSetup onCreated={() => setReloadToken((value) => value + 1)} />
  }

  const activeMembership =
    currentState.items.find((item) => item.organization_id === activeOrganizationId) ??
    currentState.items[0]

  const selectOrganization = (organizationId: string) => {
    if (!currentState.items.some((item) => item.organization_id === organizationId)) return
    setActiveOrganizationId(organizationId)
    window.localStorage.setItem(ACTIVE_ORGANIZATION_KEY, organizationId)
  }

  const contextValue: OrganizationContextValue = {
    memberships: currentState.items,
    activeMembership,
    selectOrganization,
    refreshOrganizations,
  }

  return (
    <OrganizationContext.Provider value={contextValue}>
      <CustomersProvider organizationId={activeMembership.organization_id}>
        <TasksProvider organizationId={activeMembership.organization_id}>{children}</TasksProvider>
      </CustomersProvider>
    </OrganizationContext.Provider>
  )
}

// Provider hook intentionally shares its context module.
// oxlint-disable-next-line react/only-export-components
export function useNexoraOrganization(): OrganizationContextValue {
  const context = useContext(OrganizationContext)
  if (!context) {
    throw new Error("useNexoraOrganization must be used inside NexoraBackendShell.")
  }
  return context
}

function AuthScreen() {
  const { signIn, signUp, requestPasswordReset } = useBackendAuth()
  const [mode, setMode] = useState<"sign-in" | "sign-up" | "forgot-password">("sign-in")
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setNotice(null)

    if (mode === "sign-up" && fullName.trim().length < 2) {
      setError("Enter your full name.")
      return
    }
    if (mode !== "forgot-password" && password.length < 8) {
      setError("Use a password with at least 8 characters.")
      return
    }

    setBusy(true)
    try {
      if (mode === "forgot-password") {
        await requestPasswordReset(email)
        setNotice(
          "If an account exists for this email, a password recovery link has been requested. Check your inbox.",
        )
      } else if (mode === "sign-in") {
        await signIn(email, password)
      } else {
        const result = await signUp(fullName, email, password)
        if (!result.session) {
          setNotice(
            "Your account was created. Check your email to confirm the address, then sign in.",
          )
          setMode("sign-in")
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Authentication failed. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-slate-900">
      <section className="grid w-full max-w-5xl overflow-hidden rounded-3xl bg-white shadow-2xl shadow-black/30 md:grid-cols-[1.05fr_0.95fr]">
        <div className="hidden flex-col justify-between bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-10 text-white md:flex">
          <div>
            <div className="mb-12 flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-white/10 text-lg font-bold">
                N
              </div>
              <span className="text-xl font-semibold tracking-tight">Nexora</span>
            </div>
            <p className="mb-4 text-sm font-semibold tracking-[0.2em] text-indigo-200 uppercase">
              Business operations, unified
            </p>
            <h1 className="max-w-md text-4xl leading-tight font-semibold">
              One workspace for the work that moves your business forward.
            </h1>
            <p className="mt-5 max-w-md text-sm leading-6 text-slate-300">
              Manage customers, finance, tasks, workflows and documents from a secure workspace.
            </p>
          </div>
          <p className="text-xs text-slate-400">
            Secure access powered by Supabase authentication.
          </p>
        </div>

        <div className="p-7 sm:p-10">
          <div className="mb-8 md:hidden">
            <p className="text-xl font-bold tracking-tight text-slate-950">Nexora</p>
            <p className="mt-1 text-sm text-slate-500">Business operations, unified</p>
          </div>
          <div className="mb-7">
            <p className="text-sm font-semibold text-indigo-600">WELCOME TO NEXORA</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
              {mode === "sign-in"
                ? "Sign in to your workspace"
                : mode === "sign-up"
                  ? "Create your account"
                  : "Reset your password"}
            </h2>
            <p className="mt-2 text-sm text-slate-500">
              {mode === "sign-in"
                ? "Use your work email to continue."
                : mode === "sign-up"
                  ? "Start by creating your secure account."
                  : "Enter your account email to request a secure reset link."}
            </p>
          </div>

          <form className="space-y-4" onSubmit={handleSubmit}>
            {mode === "sign-up" && (
              <label className="block text-sm font-medium text-slate-700">
                Full name
                <input
                  autoComplete="name"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm transition outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  onChange={(event) => setFullName(event.target.value)}
                  required
                  value={fullName}
                />
              </label>
            )}
            <label className="block text-sm font-medium text-slate-700">
              Work email
              <input
                autoComplete="email"
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm transition outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
            </label>
            {mode !== "forgot-password" && (
              <label className="block text-sm font-medium text-slate-700">
                Password
                <input
                  autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm transition outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  minLength={8}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </label>
            )}

            {error && (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
                {error}
              </p>
            )}
            {notice && (
              <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-700">
                {notice}
              </p>
            )}

            <button
              className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={busy}
              type="submit"
            >
              {busy
                ? "Please wait…"
                : mode === "sign-in"
                  ? "Sign in"
                  : mode === "sign-up"
                    ? "Create account"
                    : "Send reset link"}
            </button>
          </form>

          {mode === "sign-in" && (
            <button
              className="mt-4 w-full text-right text-sm font-medium text-indigo-600 hover:text-indigo-700"
              onClick={() => {
                setMode("forgot-password")
                setError(null)
                setNotice(null)
              }}
              type="button"
            >
              Forgot your password?
            </button>
          )}

          <p className="mt-6 text-center text-sm text-slate-500">
            {mode === "sign-in"
              ? "New to Nexora?"
              : mode === "sign-up"
                ? "Already have an account?"
                : "Remembered your password?"}{" "}
            <button
              className="font-semibold text-indigo-600 hover:text-indigo-700"
              onClick={() => {
                setMode(mode === "sign-in" ? "sign-up" : "sign-in")
                setError(null)
                setNotice(null)
              }}
              type="button"
            >
              {mode === "sign-in" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </div>
      </section>
    </main>
  )
}

function PasswordRecoveryScreen() {
  const { updatePassword, clearPasswordRecovery } = useBackendAuth()
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [completed, setCompleted] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)

    if (password.length < 8) {
      setError("Use a password with at least 8 characters.")
      return
    }

    if (password !== confirmation) {
      setError("The passwords do not match.")
      return
    }

    setBusy(true)

    try {
      await updatePassword(password)
      setCompleted(true)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to update your password. Request a new recovery link.",
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-slate-900">
      <section className="w-full max-w-lg rounded-3xl bg-white p-8 shadow-2xl sm:p-10">
        <p className="text-sm font-semibold tracking-[0.18em] text-indigo-600 uppercase">
          Nexora account security
        </p>

        {completed ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">
              Password updated
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-500">
              Your password has been changed successfully. Continue to your secure workspace.
            </p>
            <button
              className="mt-8 w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
              onClick={clearPasswordRecovery}
              type="button"
            >
              Continue to Nexora
            </button>
          </>
        ) : (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">
              Create a new password
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-500">
              Choose a new password for your Nexora account.
            </p>

            <form className="mt-8 space-y-4" onSubmit={handleSubmit}>
              <label className="block text-sm font-medium text-slate-700">
                New password
                <input
                  autoComplete="new-password"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  minLength={8}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </label>

              <label className="block text-sm font-medium text-slate-700">
                Confirm new password
                <input
                  autoComplete="new-password"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  minLength={8}
                  onChange={(event) => setConfirmation(event.target.value)}
                  required
                  type="password"
                  value={confirmation}
                />
              </label>

              {error && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
                  {error}
                </p>
              )}

              <button
                className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={busy}
                type="submit"
              >
                {busy ? "Updating password…" : "Update password"}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  )
}

function OrganizationSetup({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { signOut } = useBackendAuth()

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await createOrganization(name)
      onCreated()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create the workspace.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-xl rounded-3xl bg-white p-8 shadow-2xl sm:p-10">
        <p className="text-sm font-semibold tracking-[0.18em] text-indigo-600 uppercase">
          Nexora setup
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">
          Create your business workspace
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-500">
          This workspace keeps your customers, finance, tasks, workflows and documents separated
          from other businesses.
        </p>
        <form className="mt-8 space-y-4" onSubmit={handleSubmit}>
          <label className="block text-sm font-medium text-slate-700">
            Business or organization name
            <input
              autoComplete="organization"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm transition outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              maxLength={120}
              minLength={2}
              onChange={(event) => setName(event.target.value)}
              required
              value={name}
            />
          </label>
          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            disabled={busy}
            type="submit"
          >
            {busy ? "Creating workspace…" : "Create workspace"}
          </button>
        </form>
        <button
          className="mt-5 w-full text-sm font-medium text-slate-500 hover:text-slate-800"
          onClick={() => void signOut()}
          type="button"
        >
          Sign out
        </button>
      </section>
    </main>
  )
}

function LoadingScreen({ label }: { label: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 px-4 text-white">
      <div className="text-center">
        <div className="mx-auto size-9 animate-spin rounded-full border-2 border-white/20 border-t-white" />
        <p className="mt-4 text-sm text-slate-300">{label}</p>
      </div>
    </main>
  )
}

function MessageScreen({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string
  message: string
  actionLabel: string
  onAction: () => void
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-lg rounded-3xl bg-white p-8 shadow-2xl">
        <h1 className="text-2xl font-semibold text-slate-950">{title}</h1>
        <p className="mt-3 text-sm leading-6 break-words text-slate-600">{message}</p>
        <button
          className="mt-6 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
          onClick={onAction}
          type="button"
        >
          {actionLabel}
        </button>
      </section>
    </main>
  )
}

// Optional variant for modules that also support local-only development mode.
export function useOptionalNexoraOrganization(): OrganizationContextValue | null {
  return useContext(OrganizationContext)
}
