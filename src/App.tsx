import { lazy, Suspense } from "react"
import { Navigate, Route, Routes } from "react-router"
import { NexoraBackendShell } from "./components/auth/backend-shell"
import LandingPage from "./LandingPage"

const Dashboard = lazy(() => import("./Dashboard"))

function RouteLoadingFallback() {
  return (
    <main
      className="flex min-h-screen items-center justify-center bg-background text-foreground"
      role="status"
    >
      <span className="text-sm text-muted-foreground">Loading Nexora…</span>
    </main>
  )
}

function App() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route
          path="/app/*"
          element={
            <NexoraBackendShell>
              <Dashboard />
            </NexoraBackendShell>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

export default App
