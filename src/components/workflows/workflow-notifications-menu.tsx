import { useCallback, useState } from "react"
import { Bell } from "lucide-react"

import { useOptionalNexoraOrganization } from "@/components/auth/backend-shell"
import { backendConfigured } from "@/lib/backend/client"
import { listWorkflowNotifications } from "@/lib/backend/workflowAutomation"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

type NotificationItem = {
  id: string
  title: string
  message: string
  createdAt: string
  read: boolean
}

function readOfflineNotifications(): NotificationItem[] {
  try {
    const raw = window.localStorage.getItem("nexora.notifications.v1")
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null && !Array.isArray(item),
      )
      .filter(
        (item) =>
          typeof item.id === "string" &&
          typeof item.title === "string" &&
          typeof item.message === "string" &&
          typeof item.createdAt === "string",
      )
      .slice(0, 50)
      .map((item) => ({
        id: item.id as string,
        title: item.title as string,
        message: item.message as string,
        createdAt: item.createdAt as string,
        read: item.read === true,
      }))
  } catch {
    return []
  }
}

export function WorkflowNotificationsMenu() {
  const organizationId = useOptionalNexoraOrganization()?.activeMembership.organization_id ?? null
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const refresh = useCallback(async () => {
    if (!backendConfigured) {
      setNotifications(readOfflineNotifications())
      setError("")
      return
    }
    if (!organizationId) {
      setNotifications([])
      setError("Select an organization to view notifications.")
      return
    }

    setLoading(true)
    setError("")
    try {
      const rows = await listWorkflowNotifications(organizationId)
      setNotifications(
        rows.map((row) => ({
          id: row.id,
          title: row.title,
          message: row.message,
          createdAt: row.created_at,
          read: row.read_at !== null,
        })),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load notifications.")
    } finally {
      setLoading(false)
    }
  }, [organizationId])

  const unreadCount = notifications.filter((notification) => !notification.read).length

  return (
    <DropdownMenu onOpenChange={(open) => open && void refresh()}>
      <DropdownMenuTrigger
        aria-label="Notifications"
        className="relative flex size-9 items-center justify-center rounded-md border border-border bg-background hover:bg-muted"
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 min-w-3 rounded-full bg-primary px-1 text-[9px] leading-3 text-primary-foreground">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Notifications</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {loading ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">Loading notifications...</p>
        ) : error ? (
          <p className="px-2 py-3 text-sm text-destructive">{error}</p>
        ) : notifications.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">No notifications yet.</p>
        ) : (
          <div className="max-h-80 space-y-1 overflow-y-auto">
            {notifications.map((notification) => (
              <div key={notification.id} className="rounded-md px-2 py-2 hover:bg-muted">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium">{notification.title}</p>
                  {!notification.read && <span className="mt-1 size-2 rounded-full bg-primary" />}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{notification.message}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {new Date(notification.createdAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
        {backendConfigured && (
          <p className="px-2 pt-2 text-[10px] text-muted-foreground">
            Cloud notifications are read-only.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
