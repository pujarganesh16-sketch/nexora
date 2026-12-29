import { NavLink, Navigate, useLocation, useNavigate } from "react-router"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { useEffect, useRef, useState } from "react"
import type { LucideIcon } from "lucide-react"
import {
  BarChart3,
  ChevronDown,
  FileText,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Plug,
  Search,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
  X,
  BrainCircuit,
  ReceiptText,
  Zap,
} from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { toast } from "sonner"
import { CustomersModule } from "@/components/customers/customers-module"
import { DashboardOverview } from "@/components/dashboard/dashboard-overview"
import { DocumentsModule } from "@/components/documents/documents-module"
import { FinanceModule } from "@/components/finance/finance-module"
import { TasksModule } from "@/components/tasks/tasks-module"
import { useTasks } from "@/components/tasks/tasks-provider"
import { useBackendAuth } from "@/lib/backend/auth"
import { backendConfigured } from "@/lib/backend/client"
import { WorkflowsModule } from "@/components/workflows/workflows-module"
import { WorkflowNotificationsMenu } from "@/components/workflows/workflow-notifications-menu"
import { taskOverdueEvent } from "@/components/workflows/events"
import { useOptionalNexoraOrganization } from "@/components/auth/backend-shell"
import {
  dispatchWorkflowEvent,
  processWorkflowEvent,
  WORKFLOW_EVENT,
} from "@/components/workflows/runtime"
import type { WorkflowEvent } from "@/components/workflows/types"

type NavigationItem = {
  label: string
  description: string
  icon: LucideIcon
}

const navigationGroups: {
  title: string
  items: NavigationItem[]
}[] = [
  {
    title: "WORKSPACE",
    items: [
      {
        label: "Overview",
        description: "Your business operations at a glance.",
        icon: LayoutDashboard,
      },
      {
        label: "AI Assistant",
        description: "An intelligent assistant for business operations.",
        icon: BrainCircuit,
      },
      {
        label: "Workflows",
        description: "Organise and automate business processes.",
        icon: Workflow,
      },
      {
        label: "Documents",
        description: "Manage and process business documents.",
        icon: FileText,
      },
      {
        label: "Invoices",
        description: "Review and process invoice information.",
        icon: ReceiptText,
      },
      {
        label: "Customers",
        description: "Manage customer information and relationships.",
        icon: Users,
      },
      {
        label: "Tasks",
        description: "Track assignments and operational work.",
        icon: ListChecks,
      },
    ],
  },
  {
    title: "MANAGEMENT",
    items: [
      {
        label: "Analytics",
        description: "Explore operational reports and insights.",
        icon: BarChart3,
      },
      {
        label: "Integrations",
        description: "Connect external business applications.",
        icon: Plug,
      },
      {
        label: "Settings",
        description: "Manage workspace preferences.",
        icon: Settings,
      },
    ],
  },
]

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
        <span aria-hidden="true" className="inline-flex items-center justify-center font-semibold">
          N
        </span>
      </div>

      <div>
        <p className="text-[17px] font-bold tracking-tight text-foreground">Nexora</p>
        <p className="text-[9px] font-semibold tracking-[0.19em] text-muted-foreground uppercase">
          Business operations
        </p>
      </div>
    </div>
  )
}

function normalizePathname(pathname: string): string {
  let end = pathname.length
  while (end > 1 && pathname.codePointAt(end - 1) === 47) end -= 1
  return pathname.slice(0, end)
}

function getModulePath(label: string) {
  return label === "Overview" ? "/app" : `/app/${label.toLowerCase().replace(/\s+/g, "-")}`
}

function Navigation({ onClose }: Readonly<{ onClose?: () => void }>) {
  const { user } = useBackendAuth()

  const metadataName = user?.user_metadata?.full_name

  const displayName =
    typeof metadataName === "string" && metadataName.trim().length > 0
      ? metadataName.trim()
      : (user?.email?.split("@")[0] ?? "Demo User")

  const userEmail = user?.email ?? "Local preview"

  const userInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "NX"

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-19 shrink-0 items-center justify-between border-b border-sidebar-border px-5">
        <Brand />

        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close navigation"
            className="lg:hidden"
          >
            <X size={18} />
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-5">
        <button
          type="button"
          onClick={() => toast.info("Workspace switching will be implemented later.")}
          className="mb-7 flex w-full items-center gap-3 rounded-xl border border-sidebar-border bg-muted/50 p-3 text-left transition-colors hover:bg-muted"
        >
          <div className="flex size-9 items-center justify-center rounded-lg bg-card text-primary shadow-sm">
            <Zap size={17} />
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-foreground">My Workspace</p>
            <p className="text-[10px] text-muted-foreground">Demonstration account</p>
          </div>

          <ChevronDown size={15} className="text-muted-foreground" />
        </button>

        {navigationGroups.map((group) => (
          <section key={group.title} className="mb-7">
            <p className="mb-3 px-3 text-[10px] font-bold tracking-[0.15em] text-muted-foreground">
              {group.title}
            </p>

            <nav aria-label={group.title} className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon
                const modulePath = getModulePath(item.label)

                return (
                  <NavLink
                    to={modulePath}
                    end
                    key={item.label}
                    onClick={onClose}
                    className={({ isActive }) =>
                      `flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[12px] font-medium transition-colors duration-150 ${
                        isActive
                          ? "bg-primary/10 text-primary"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon size={17} strokeWidth={1.9} />
                        <span>{item.label}</span>

                        {isActive && <span className="ml-auto size-1.5 rounded-full bg-primary" />}
                      </>
                    )}
                  </NavLink>
                )
              })}
            </nav>
          </section>
        ))}
      </div>

      <Separator />

      <div className="shrink-0 p-4">
        <div className="mb-3 rounded-xl bg-primary/5 p-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-primary" />
            <span className="text-[11px] font-semibold text-foreground">Development preview</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
            Live services will be connected during backend development.
          </p>
        </div>

        <div className="flex items-center gap-3 rounded-xl p-2">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
            {userInitials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-foreground">{displayName}</p>
            <p className="truncate text-[10px] text-muted-foreground">{userEmail}</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function renderDashboardPage(
  activePage: string,
  CurrentIcon: LucideIcon,
  currentModule: NavigationItem | undefined,
  navigate: (page: string) => void,
  searchQuery: string,
  setSearchQuery: (value: string) => void,
) {
  switch (activePage) {
    case "Documents":
      return <DocumentsModule />
    case "Invoices":
      return <FinanceModule />
    case "Customers":
      return <CustomersModule />
    case "Tasks":
      return <TasksModule />
    case "Workflows":
      return <WorkflowsModule />
    case "Overview":
      return (
        <DashboardOverview
          navigate={navigate}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
        />
      )
    default:
      return (
        <div className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center text-center">
          <div className="mb-5 flex size-16 items-center justify-center rounded-2xl border border-border bg-card text-primary shadow-sm">
            <CurrentIcon size={27} />
          </div>

          <Badge className="mb-3 rounded-full border border-primary/20 bg-primary/10 text-[9px] text-primary hover:bg-primary/10">
            DEVELOPMENT ROADMAP
          </Badge>

          <h1 className="text-2xl font-bold tracking-tight text-foreground">{activePage}</h1>

          <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
            {currentModule?.description}
          </p>

          <Card className="mt-7 w-full gap-3 border-border bg-card p-5 text-left shadow-sm">
            <div className="flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <span
                  aria-hidden="true"
                  className="inline-flex items-center justify-center font-semibold"
                >
                  N
                </span>
              </div>
              <div>
                <p className="text-xs font-semibold text-foreground">Module foundation</p>
                <p className="text-[10px] text-muted-foreground">
                  Planned for a future development stage
                </p>
              </div>
            </div>

            <Separator />

            <p className="text-xs leading-relaxed text-muted-foreground">
              This navigation is functional, but the module does not yet include its complete
              business logic, database or integrations. We will implement it incrementally.
            </p>
          </Card>

          <Button onClick={() => navigate("Overview")} className="mt-6">
            <LayoutDashboard size={15} />
            Return to overview
          </Button>
        </div>
      )
  }
}

function App() {
  const { tasks, loading: tasksLoading, resolveBackendTaskId } = useTasks()
  const organizationId = useOptionalNexoraOrganization()?.activeMembership.organization_id ?? null
  const { user, signOut } = useBackendAuth()
  const [signingOut, setSigningOut] = useState(false)

  const metadataName = user?.user_metadata?.full_name

  const displayName =
    typeof metadataName === "string" && metadataName.trim().length > 0
      ? metadataName.trim()
      : (user?.email?.split("@")[0] ?? "Demo User")

  const userEmail = user?.email ?? "Local preview"

  const userInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "NX"

  const handleSignOut = async () => {
    if (signingOut) return

    setSigningOut(true)

    try {
      await signOut()
      toast.success("Signed out successfully.")
    } catch (error) {
      setSigningOut(false)
      toast.error(error instanceof Error ? error.message : "Unable to sign out. Please try again.")
    }
  }
  const processedOverdueTasks = useRef(new Set<string>())
  const location = useLocation()
  const routerNavigate = useNavigate()
  const [searchQuery, setSearchQuery] = useState("")
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  useEffect(() => {
    if (backendConfigured) return
    const listener = (event: Event) => {
      processWorkflowEvent((event as CustomEvent<WorkflowEvent>).detail)
    }
    window.addEventListener(WORKFLOW_EVENT, listener)
    return () => window.removeEventListener(WORKFLOW_EVENT, listener)
  }, [])

  useEffect(() => {
    processedOverdueTasks.current.clear()
  }, [organizationId])

  useEffect(() => {
    if (tasksLoading) return

    for (const task of tasks) {
      if (!task.dueDate || task.status === "Completed" || task.status === "Cancelled") continue
      const overdueAt = new Date(`${task.dueDate}T23:59:59`).getTime()
      if (!(overdueAt < Date.now())) continue

      const taskId = backendConfigured ? resolveBackendTaskId(task.id) : task.id
      if (!taskId) continue
      const eventKey = `overdue:${taskId}:${task.dueDate}`
      if (processedOverdueTasks.current.has(eventKey)) continue
      processedOverdueTasks.current.add(eventKey)

      void dispatchWorkflowEvent(
        taskOverdueEvent(task, taskId, backendConfigured),
        organizationId,
      ).catch((cause: unknown) => {
        processedOverdueTasks.current.delete(eventKey)
        toast.error(
          cause instanceof Error
            ? `Overdue task workflow event could not be sent: ${cause.message}`
            : "Overdue task workflow event could not be sent.",
        )
      })
    }
  }, [tasks, tasksLoading, organizationId, resolveBackendTaskId])

  const pathname = normalizePathname(location.pathname)

  const currentModule = navigationGroups
    .flatMap((group) => group.items)
    .find((item) => pathname === getModulePath(item.label))

  const activePage = currentModule?.label ?? "Overview"

  const CurrentIcon = currentModule?.icon ?? LayoutDashboard

  const navigate = (page: string) => {
    void routerNavigate(getModulePath(page))
  }

  if (!currentModule) {
    return <Navigate to="/app" replace />
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          id="nexora-mobile-navigation"
          side="left"
          showCloseButton={false}
          className="w-66 max-w-[85vw] border-r border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Nexora main navigation</SheetTitle>

          <SheetDescription className="sr-only">
            Navigate between the modules in your Nexora workspace.
          </SheetDescription>

          <Navigation onClose={() => setMobileNavOpen(false)} />
        </SheetContent>
      </Sheet>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-66 border-r border-sidebar-border bg-sidebar lg:block">
        <Navigation />
      </aside>

      <div className="min-w-0 lg:pl-66">
        <header className="sticky top-0 z-30 flex h-19 items-center justify-between border-b border-border bg-background/95 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              aria-expanded={mobileNavOpen}
              aria-controls="nexora-mobile-navigation"
              className="lg:hidden"
            >
              <Menu size={18} />
            </Button>

            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                <span>Workspace</span>
                <span>/</span>
                <span className="truncate font-semibold text-foreground">{activePage}</span>
              </div>
              <p className="mt-1 truncate text-[11px] text-muted-foreground">
                Your business operations workspace
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {activePage === "Overview" && (
              <div className="relative hidden w-47.5 sm:block xl:w-57.5">
                <Search
                  size={15}
                  className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search tasks and activity"
                  aria-label="Search tasks and activity"
                  className="h-9 border-border bg-card pr-9 pl-9 text-xs shadow-none focus-visible:ring-primary/20"
                />
                {searchQuery && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Clear task and activity search"
                    className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
                    onClick={() => setSearchQuery("")}
                  >
                    <X size={14} />
                  </Button>
                )}
              </div>
            )}

            <WorkflowNotificationsMenu />

            <Separator orientation="vertical" className="mx-1 hidden h-7 sm:block" />

            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="Open account menu"
                  className="flex items-center gap-2 rounded-lg p-1.5 transition-colors hover:bg-muted"
                >
                  <div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">
                    {userInitials}
                  </div>
                  <div className="hidden text-left sm:block">
                    <p className="text-[11px] font-semibold text-foreground">{displayName}</p>
                    <p className="max-w-40 truncate text-[9px] text-muted-foreground">
                      {userEmail}
                    </p>
                  </div>
                  <ChevronDown size={14} className="hidden text-muted-foreground sm:block" />
                </DropdownMenuTrigger>

                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-normal">
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-medium">{displayName}</span>
                        <span className="text-xs break-all text-muted-foreground">{userEmail}</span>
                      </div>
                    </DropdownMenuLabel>
                  </DropdownMenuGroup>

                  <DropdownMenuSeparator />

                  <DropdownMenuItem
                    variant="destructive"
                    disabled={signingOut}
                    onClick={() => void handleSignOut()}
                  >
                    <LogOut size={16} />
                    <span>{signingOut ? "Signing out..." : "Sign out"}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div
                className="flex items-center gap-2 rounded-lg p-1.5"
                aria-label="Local demonstration profile"
              >
                <div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">
                  {userInitials}
                </div>
                <div className="hidden text-left sm:block">
                  <p className="text-[11px] font-semibold text-foreground">{displayName}</p>
                  <p className="text-[9px] text-muted-foreground">{userEmail}</p>
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1540px] px-4 py-7 sm:px-6 sm:py-8 lg:px-8">
          {renderDashboardPage(
            activePage,
            CurrentIcon,
            currentModule,
            navigate,
            searchQuery,
            setSearchQuery,
          )}
        </main>
      </div>
    </div>
  )
}

export default App
