import { useEffect, useMemo, useState } from "react"
import {
  AlarmClock,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CircleHelp,
  ListChecks,
  RefreshCw,
  Search,
  Workflow,
  X,
} from "lucide-react"

import { useTasks } from "@/components/tasks/tasks-provider"
import { taskStatuses } from "@/components/tasks/types"
import type { TaskStatus } from "@/components/tasks/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  getDashboardDateKey,
  getDashboardTaskReason,
  getNextDashboardMidnight,
  getDashboardActivity,
  selectDashboardActionTasks,
  summarizeDashboardTasks,
} from "./overview-model"

type DashboardOverviewProps = {
  navigate: (page: string) => void
  searchQuery: string
  setSearchQuery: (value: string) => void
}

function formatDueDate(value: string): string {
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return "No due date"
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date)
}

function formatTaskReason(task: Parameters<typeof getDashboardTaskReason>[0], today: string) {
  const reason = getDashboardTaskReason(task, today)
  if (reason.startsWith("Overdue ·")) return `Overdue · ${formatDueDate(task.dueDate)}`
  if (reason === `Due ${task.dueDate}`) return `Due ${formatDueDate(task.dueDate)}`
  return reason
}

function useDashboardToday() {
  const [today, setToday] = useState(() => getDashboardDateKey(new Date()))

  useEffect(() => {
    let timeout: number | undefined
    const sync = () => {
      const now = new Date()
      setToday(getDashboardDateKey(now))
      if (timeout !== undefined) window.clearTimeout(timeout)
      timeout = window.setTimeout(
        sync,
        Math.max(1, getNextDashboardMidnight(now).getTime() - now.getTime() + 25),
      )
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") sync()
    }

    sync()
    window.addEventListener("focus", sync)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      if (timeout !== undefined) window.clearTimeout(timeout)
      window.removeEventListener("focus", sync)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [])

  return today
}

function formatActivityTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Unknown time"
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    date,
  )
}

function StatCard({
  label,
  value,
  description,
  icon: Icon,
  tone = "default",
}: {
  label: string
  value: number
  description: string
  icon: typeof ListChecks
  tone?: "default" | "attention"
}) {
  return (
    <Card className="min-w-0 gap-3 border-border py-4 shadow-sm sm:py-5">
      <CardHeader className="flex flex-row items-start justify-between gap-3 px-4 pb-0 sm:px-5">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p
            className={`mt-2 text-3xl font-semibold tracking-tight tabular-nums ${tone === "attention" && value > 0 ? "text-destructive" : "text-foreground"}`}
          >
            {value}
          </p>
        </div>
        <div
          className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${tone === "attention" && value > 0 ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}
          aria-hidden="true"
        >
          <Icon size={18} />
        </div>
      </CardHeader>
      <CardContent className="px-4 pt-0 sm:px-5">
        <p className="text-[11px] leading-5 text-muted-foreground">{description}</p>
      </CardContent>
    </Card>
  )
}

function LoadingOverview() {
  return (
    <div aria-label="Loading task overview" role="status" className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-2">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-32" />
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
      </div>
      <span className="sr-only">Loading your task data.</span>
    </div>
  )
}

function TaskStatusRow({
  status,
  count,
  total,
}: {
  status: TaskStatus
  count: number
  total: number
}) {
  const percent = total === 0 ? 0 : Math.round((count / total) * 100)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_2.25rem] items-center gap-x-3 gap-y-1.5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="truncate text-xs text-foreground">{status}</span>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">{count}</span>
      </div>
      <span className="text-right text-[10px] text-muted-foreground tabular-nums">{percent}%</span>
      <div
        className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={`${status} tasks`}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={count}
      >
        <div
          className={`h-full rounded-full ${status === "Blocked" ? "bg-destructive" : "bg-primary"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}

export function DashboardOverview({
  navigate,
  searchQuery,
  setSearchQuery,
}: DashboardOverviewProps) {
  const { tasks, loading, error, migrationRequired, cacheWarning, refresh } = useTasks()
  const today = useDashboardToday()
  const summaryDate = useMemo(() => (today ? new Date(`${today}T12:00:00`) : undefined), [today])
  const summary = useMemo(() => summarizeDashboardTasks(tasks, summaryDate), [tasks, summaryDate])
  const actionSelection = useMemo(
    () => selectDashboardActionTasks(tasks, summaryDate, searchQuery),
    [tasks, searchQuery, summaryDate],
  )
  const recentActivity = useMemo(
    () => getDashboardActivity(tasks, searchQuery),
    [tasks, searchQuery],
  )
  const statusCounts = useMemo(
    () =>
      taskStatuses.map((status) => ({
        status,
        count: tasks.filter((task) => task.status === status).length,
      })),
    [tasks],
  )
  if (loading) return <LoadingOverview />

  return (
    <div className="space-y-6 sm:space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold tracking-[0.12em] text-primary uppercase">
            Workspace overview
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-[29px]">
            Your work, at a glance
          </h1>
          <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">
            See what is due, what needs attention, and how work is moving.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate("Workflows")}>
            <Workflow size={15} />
            Open workflows
          </Button>
          <Button size="sm" onClick={() => navigate("Tasks")}>
            <ListChecks size={15} />
            Open tasks
            <ArrowRight size={14} />
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm text-destructive">Tasks could not be refreshed: {error}</p>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw size={14} />
            Retry
          </Button>
        </div>
      )}

      {migrationRequired && (
        <div className="flex flex-col gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">Import your existing tasks</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Your browser tasks are preserved. Import them to use the shared workspace list.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate("Tasks")}>
            Review import
            <ArrowRight size={14} />
          </Button>
        </div>
      )}

      {cacheWarning && (
        <p
          role="status"
          className="rounded-lg border border-border bg-card px-4 py-3 text-xs text-muted-foreground"
        >
          {cacheWarning}
        </p>
      )}

      {tasks.length === 0 ? (
        <Card className="border-dashed py-8 shadow-none sm:py-12">
          <CardContent className="items-center px-5 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <ListChecks size={22} />
            </div>
            <h2 className="mt-1 text-lg font-semibold">
              {error ? "Task data is unavailable" : "Your task list is clear"}
            </h2>
            <p className="max-w-md text-sm leading-6 text-muted-foreground">
              {error
                ? "Refresh the task connection to load your workspace data."
                : "Add a task to start tracking due dates, priorities, and recent work here."}
            </p>
            {!error && (
              <Button className="mt-2" onClick={() => navigate("Tasks")}>
                Go to tasks
                <ArrowRight size={14} />
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <section
            aria-label="Task overview metrics"
            className="grid grid-cols-2 gap-3 xl:grid-cols-4"
          >
            <StatCard
              label="Open tasks"
              value={summary.open}
              description={`${summary.total} total task${summary.total === 1 ? "" : "s"}`}
              icon={ListChecks}
            />
            <StatCard
              label="Overdue"
              value={summary.overdue}
              description="Open tasks past their due date"
              icon={AlarmClock}
              tone="attention"
            />
            <StatCard
              label="Due in 7 days"
              value={summary.dueSoon}
              description="Including tasks due today"
              icon={CalendarClock}
            />
            <StatCard
              label="Completed"
              value={summary.completed}
              description="Completed tasks in this workspace"
              icon={CheckCircle2}
            />
          </section>

          <section className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
            <Card className="min-w-0 gap-4 py-5 shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between gap-3 px-5 pb-0">
                <div>
                  <CardTitle className="text-base">Needs attention</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Overdue, upcoming, and high-priority tasks
                  </p>
                </div>
                <Badge variant="outline" className="shrink-0 tabular-nums">
                  {actionSelection.tasks.length} shown
                  {actionSelection.total > actionSelection.tasks.length &&
                    ` of ${actionSelection.total}`}
                </Badge>
              </CardHeader>
              <CardContent className="px-5">
                {actionSelection.tasks.length === 0 ? (
                  <div className="flex items-start gap-3 rounded-lg bg-muted/50 p-4">
                    <CircleHelp size={18} className="mt-0.5 shrink-0 text-primary" />
                    <div>
                      <p className="text-sm font-medium">
                        {searchQuery.trim()
                          ? "No matching tasks need attention"
                          : "Nothing needs attention right now"}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        {searchQuery.trim()
                          ? "Try another search or clear the search to see the full queue."
                          : "New due dates and high-priority tasks will appear here."}
                      </p>
                    </div>
                    {searchQuery.trim() && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="ml-auto shrink-0"
                        onClick={() => setSearchQuery("")}
                      >
                        Clear search
                      </Button>
                    )}
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {actionSelection.tasks.map((task) => (
                      <li key={task.id} className="flex min-w-0 items-start gap-3 py-3 first:pt-1">
                        <span
                          aria-hidden="true"
                          className={`mt-1.5 size-2.5 shrink-0 rounded-full ${formatTaskReason(task, today).startsWith("Overdue") ? "bg-destructive" : task.priority === "Urgent" ? "bg-amber-600" : "bg-primary"}`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 text-sm font-medium text-foreground">
                            {task.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                            <span>{formatTaskReason(task, today)}</span>
                            {task.assignee && <span>· {task.assignee}</span>}
                          </div>
                        </div>
                        <Badge
                          variant={task.priority === "Urgent" ? "destructive" : "secondary"}
                          className="shrink-0"
                        >
                          {task.priority}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2 w-full"
                  onClick={() => navigate("Tasks")}
                >
                  Open task list
                  <ArrowRight size={14} />
                </Button>
              </CardContent>
            </Card>

            <Card className="min-w-0 gap-4 py-5 shadow-sm">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-base">Workload by status</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {summary.total} task{summary.total === 1 ? "" : "s"} across the current list
                </p>
              </CardHeader>
              <CardContent className="gap-4 px-5">
                {statusCounts.map(({ status, count }) => (
                  <TaskStatusRow key={status} status={status} count={count} total={summary.total} />
                ))}
              </CardContent>
            </Card>
          </section>

          <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-sm">
            <CardHeader className="flex flex-col justify-between gap-3 border-b border-border px-5 py-5 sm:flex-row sm:items-center">
              <div>
                <CardTitle className="text-base">Recent task activity</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  Updates recorded on tasks in this workspace
                </p>
              </div>
              <div className="relative w-full sm:hidden">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search tasks and activity"
                  aria-label="Search tasks and activity"
                  className="h-9 pr-9 pl-9 text-xs"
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
            </CardHeader>
            <CardContent className="p-0">
              {recentActivity.length === 0 ? (
                <div className="px-5 py-9 text-center">
                  <p className="text-sm font-medium">
                    {searchQuery.trim() ? "No matching task activity" : "No task activity yet"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {searchQuery.trim()
                      ? "Try another search term."
                      : "Task creation and updates will appear here."}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {recentActivity.map((activity) => (
                    <li
                      key={activity.id}
                      className="flex min-w-0 flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <ListChecks size={15} />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{activity.taskTitle}</p>
                          <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">
                            {activity.detail}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center justify-between gap-3 pl-11 sm:justify-end sm:pl-0">
                        <Badge variant="secondary">{activity.type}</Badge>
                        <time
                          dateTime={activity.createdAt}
                          className="text-[10px] text-muted-foreground"
                        >
                          {formatActivityTime(activity.createdAt)}
                        </time>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
