import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { OrganizationMembership } from "../../lib/backend/organizations";
import { createOrganization, listMyOrganizations } from "../../lib/backend/organizations";
import { backendConfigured } from "../../lib/backend/client";
import { BackendAuthProvider, useBackendAuth } from "../../lib/backend/auth";

const ACTIVE_ORGANIZATION_KEY = "nexora.activeOrganizationId";

type OrganizationContextValue = {
  memberships: OrganizationMembership[];
  activeMembership: OrganizationMembership;
  selectOrganization: (organizationId: string) => void;
  refreshOrganizations: () => Promise<void>;
};

const OrganizationContext = createContext<OrganizationContextValue | null>(null);

export function NexoraBackendShell({ children }: { children: ReactNode }) {
  return (
    <BackendAuthProvider>
      <BackendGate>{children}</BackendGate>
    </BackendAuthProvider>
  );
}

function BackendGate({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useBackendAuth();
  const [membershipState, setMembershipState] = useState<{
    userId: string;
    items: OrganizationMembership[];
    error: string | null;
  } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(() =>
    window.localStorage.getItem(ACTIVE_ORGANIZATION_KEY),
  );

  const refreshOrganizations = useCallback(async () => {
    if (!user) return;
    const items = await listMyOrganizations();
    setMembershipState({ userId: user.id, items, error: null });
  }, [user]);

  const userId = user?.id;

  useEffect(() => {
    if (!backendConfigured || !userId) return;

    let active = true;
    void listMyOrganizations()
      .then((items) => {
        if (active) setMembershipState({ userId, items, error: null });
      })
      .catch((error: unknown) => {
        if (active) {
          setMembershipState({
            userId,
            items: [],
            error: error instanceof Error ? error.message : "Unable to load your workspaces.",
          });
        }
      });

    return () => {
      active = false;
    };
  }, [userId, reloadToken]);

  if (!backendConfigured) return <>{children}</>;
  if (authLoading) return <LoadingScreen label="Restoring your secure session…" />;
  if (!user) return <AuthScreen />;

  const currentState = membershipState?.userId === user.id ? membershipState : null;
  if (!currentState) return <LoadingScreen label="Loading your workspace…" />;
  if (currentState.error) {
    return (
      <MessageScreen
        title="We couldn’t load your workspace"
        message={currentState.error}
        actionLabel="Try again"
        onAction={() => setReloadToken((value) => value + 1)}
      />
    );
  }
  if (currentState.items.length === 0) {
    return <OrganizationSetup onCreated={() => setReloadToken((value) => value + 1)} />;
  }

  const activeMembership =
    currentState.items.find((item) => item.organization_id === activeOrganizationId) ??
    currentState.items[0];

  const selectOrganization = (organizationId: string) => {
    if (!currentState.items.some((item) => item.organization_id === organizationId)) return;
    setActiveOrganizationId(organizationId);
    window.localStorage.setItem(ACTIVE_ORGANIZATION_KEY, organizationId);
  };

  const contextValue: OrganizationContextValue = {
    memberships: currentState.items,
    activeMembership,
    selectOrganization,
    refreshOrganizations,
  };

  return (
    <OrganizationContext.Provider value={contextValue}>
      {children}
    </OrganizationContext.Provider>
  );
}

export function useNexoraOrganization(): OrganizationContextValue {
  const context = useContext(OrganizationContext);
  if (!context) {
    throw new Error("useNexoraOrganization must be used inside NexoraBackendShell.");
  }
  return context;
}

function AuthScreen() {
  const { signIn, signUp } = useBackendAuth();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (mode === "sign-up" && fullName.trim().length < 2) {
      setError("Enter your full name.");
      return;
    }
    if (password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "sign-in") {
        await signIn(email, password);
      } else {
        const result = await signUp(fullName, email, password);
        if (!result.session) {
          setNotice("Your account was created. Check your email to confirm the address, then sign in.");
          setMode("sign-in");
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Authentication failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-slate-900">
      <section className="grid w-full max-w-5xl overflow-hidden rounded-3xl bg-white shadow-2xl shadow-black/30 md:grid-cols-[1.05fr_0.95fr]">
        <div className="hidden flex-col justify-between bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-10 text-white md:flex">
          <div>
            <div className="mb-12 flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-white/10 text-lg font-bold">N</div>
              <span className="text-xl font-semibold tracking-tight">Nexora</span>
            </div>
            <p className="mb-4 text-sm font-semibold uppercase tracking-[0.2em] text-indigo-200">Business operations, unified</p>
            <h1 className="max-w-md text-4xl font-semibold leading-tight">One workspace for the work that moves your business forward.</h1>
            <p className="mt-5 max-w-md text-sm leading-6 text-slate-300">Manage customers, finance, tasks, workflows and documents from a secure workspace.</p>
          </div>
          <p className="text-xs text-slate-400">Secure access powered by Supabase authentication.</p>
        </div>

        <div className="p-7 sm:p-10">
          <div className="mb-8 md:hidden">
            <p className="text-xl font-bold tracking-tight text-slate-950">Nexora</p>
            <p className="mt-1 text-sm text-slate-500">Business operations, unified</p>
          </div>
          <div className="mb-7">
            <p className="text-sm font-semibold text-indigo-600">WELCOME TO NEXORA</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
              {mode === "sign-in" ? "Sign in to your workspace" : "Create your account"}
            </h2>
            <p className="mt-2 text-sm text-slate-500">
              {mode === "sign-in" ? "Use your work email to continue." : "Start by creating your secure account."}
            </p>
          </div>

          <form className="space-y-4" onSubmit={handleSubmit}>
            {mode === "sign-up" && (
              <label className="block text-sm font-medium text-slate-700">
                Full name
                <input
                  autoComplete="name"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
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
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Password
              <input
                autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                minLength={8}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </label>

            {error && <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">{error}</p>}
            {notice && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-700">{notice}</p>}

            <button
              className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={busy}
              type="submit"
            >
              {busy ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500">
            {mode === "sign-in" ? "New to Nexora?" : "Already have an account?"}{" "}
            <button
              className="font-semibold text-indigo-600 hover:text-indigo-700"
              onClick={() => {
                setMode(mode === "sign-in" ? "sign-up" : "sign-in");
                setError(null);
                setNotice(null);
              }}
              type="button"
            >
              {mode === "sign-in" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}

function OrganizationSetup({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { signOut } = useBackendAuth();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await createOrganization(name);
      onCreated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create the workspace.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-xl rounded-3xl bg-white p-8 shadow-2xl sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-indigo-600">Nexora setup</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">Create your business workspace</h1>
        <p className="mt-3 text-sm leading-6 text-slate-500">This workspace keeps your customers, finance, tasks, workflows and documents separated from other businesses.</p>
        <form className="mt-8 space-y-4" onSubmit={handleSubmit}>
          <label className="block text-sm font-medium text-slate-700">
            Business or organization name
            <input
              autoComplete="organization"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              maxLength={120}
              minLength={2}
              onChange={(event) => setName(event.target.value)}
              required
              value={name}
            />
          </label>
          {error && <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">{error}</p>}
          <button className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60" disabled={busy} type="submit">
            {busy ? "Creating workspace…" : "Create workspace"}
          </button>
        </form>
        <button className="mt-5 w-full text-sm font-medium text-slate-500 hover:text-slate-800" onClick={() => void signOut()} type="button">
          Sign out
        </button>
      </section>
    </main>
  );
}

function LoadingScreen({ label }: { label: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 px-4 text-white">
      <div className="text-center">
        <div className="mx-auto size-9 animate-spin rounded-full border-2 border-white/20 border-t-white" />
        <p className="mt-4 text-sm text-slate-300">{label}</p>
      </div>
    </main>
  );
}

function MessageScreen({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-lg rounded-3xl bg-white p-8 shadow-2xl">
        <h1 className="text-2xl font-semibold text-slate-950">{title}</h1>
        <p className="mt-3 break-words text-sm leading-6 text-slate-600">{message}</p>
        <button className="mt-6 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700" onClick={onAction} type="button">
          {actionLabel}
        </button>
      </section>
    </main>
  );
}
