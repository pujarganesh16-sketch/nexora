import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import type { Session, User } from "@supabase/supabase-js"
import { backendConfigured, getSupabaseClient } from "./client"

type SignUpResult = {
  user: User | null
  session: Session | null
}

type BackendAuthContextValue = {
  user: User | null
  session: Session | null
  loading: boolean
  passwordRecovery: boolean
  signIn: (email: string, password: string) => Promise<void>
  signUp: (fullName: string, email: string, password: string) => Promise<SignUpResult>
  signOut: () => Promise<void>
  requestPasswordReset: (email: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>
  clearPasswordRecovery: () => void
}

const BackendAuthContext = createContext<BackendAuthContextValue | null>(null)

export function BackendAuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(backendConfigured)
  const [passwordRecovery, setPasswordRecovery] = useState(() => {
    const searchParams = new URLSearchParams(window.location.search)
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""))

    return (
      searchParams.get("auth") === "recovery" ||
      searchParams.get("type") === "recovery" ||
      hashParams.get("type") === "recovery"
    )
  })

  useEffect(() => {
    if (!backendConfigured) return

    let active = true
    const supabase = getSupabaseClient()

    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return
        if (error) throw error
        setSession(data.session)
      })
      .catch((error: unknown) => {
        if (active) {
          console.error("Unable to restore Nexora session:", error)
          setSession(null)
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return

      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecovery(true)
      }

      if (event === "SIGNED_OUT") {
        setPasswordRecovery(false)
      }

      setSession(nextSession)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await getSupabaseClient().auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    })
    if (error) throw error
  }, [])

  const signUp = useCallback(async (fullName: string, email: string, password: string) => {
    const { data, error } = await getSupabaseClient().auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
        },
      },
    })
    if (error) throw error
    return { user: data.user, session: data.session }
  }, [])

  const signOut = useCallback(async () => {
    const { error } = await getSupabaseClient().auth.signOut()
    if (error) throw error
  }, [])

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await getSupabaseClient().auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      {
        redirectTo: `${window.location.origin}/app?auth=recovery`,
      },
    )

    if (error) throw error
  }, [])

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await getSupabaseClient().auth.updateUser({
      password,
    })

    if (error) throw error
  }, [])

  const clearPasswordRecovery = useCallback(() => {
    setPasswordRecovery(false)

    const url = new URL(window.location.href)
    url.searchParams.delete("auth")
    url.searchParams.delete("type")
    url.hash = ""

    window.history.replaceState({}, "", `${url.pathname}${url.search}`)
  }, [])

  const value = useMemo<BackendAuthContextValue>(
    () => ({
      user: session?.user ?? null,
      session,
      loading,
      passwordRecovery,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
      updatePassword,
      clearPasswordRecovery,
    }),
    [
      session,
      loading,
      passwordRecovery,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
      updatePassword,
      clearPasswordRecovery,
    ],
  )

  return <BackendAuthContext.Provider value={value}>{children}</BackendAuthContext.Provider>
}

// Provider hook intentionally shares its context module.
// oxlint-disable-next-line react/only-export-components
export function useBackendAuth(): BackendAuthContextValue {
  const context = useContext(BackendAuthContext)
  if (!context) {
    throw new Error("useBackendAuth must be used inside BackendAuthProvider.")
  }
  return context
}
