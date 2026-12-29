import { useMemo, useState } from "react"
import type { FormEvent } from "react"
import { Archive, Building2, Eye, Mail, Pencil, Phone, Plus, Search, Users } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useCustomers } from "./customers-provider"
import type {
  Customer,
  CustomerInteractionType,
  CustomerStatus,
  EditableCustomerStatus,
} from "./customers-provider"

type CustomerForm = {
  name: string
  company: string
  email: string
  phone: string
  status: EditableCustomerStatus
}

const emptyForm: CustomerForm = {
  name: "",
  company: "",
  email: "",
  phone: "",
  status: "Prospect",
}

const statusStyles: Record<CustomerStatus, string> = {
  Active: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Prospect: "border-blue-200 bg-blue-50 text-blue-800",
  Inactive: "border-slate-200 bg-slate-100 text-slate-700",
  Archived: "border-amber-200 bg-amber-50 text-amber-800",
}

function getInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase()
}

function formatDate(value: string) {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) return "Unknown date"

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

export function CustomersModule() {
  const {
    customers,
    loading,
    error,
    cacheWarning,
    backendEnabled,
    migrationRequired,
    importing,
    canWrite,
    refresh,
    importLocalCustomers,
    createCustomer,
    updateCustomer,
    archiveCustomer,
    addInteraction,
  } = useCustomers()
  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("All")
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const [customerToArchive, setCustomerToArchive] = useState<Customer | null>(null)
  const [viewingCustomerId, setViewingCustomerId] = useState<string | null>(null)
  const [form, setForm] = useState<CustomerForm>(emptyForm)
  const [formError, setFormError] = useState("")
  const [interactionType, setInteractionType] = useState<CustomerInteractionType>("Note")
  const [interactionNote, setInteractionNote] = useState("")

  const viewingCustomer = customers.find((customer) => customer.id === viewingCustomerId) ?? null

  const filteredCustomers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()

    return customers.filter((customer) => {
      const matchesQuery =
        !query ||
        `${customer.name} ${customer.company} ${customer.email} ${customer.phone}`
          .toLowerCase()
          .includes(query)

      const matchesStatus = statusFilter === "All" || customer.status === statusFilter

      return matchesQuery && matchesStatus
    })
  }, [customers, searchQuery, statusFilter])

  const activeCount = customers.filter((customer) => customer.status === "Active").length
  const prospectCount = customers.filter((customer) => customer.status === "Prospect").length

  function openCreateForm() {
    setEditingCustomer(null)
    setForm(emptyForm)
    setFormError("")
    setIsFormOpen(true)
  }

  function openEditForm(customer: Customer) {
    setEditingCustomer(customer)
    setForm({
      name: customer.name,
      company: customer.company,
      email: customer.email,
      phone: customer.phone,
      status: customer.status === "Archived" ? "Inactive" : customer.status,
    })
    setFormError("")
    setIsFormOpen(true)
  }

  async function handleSaveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const normalizedEmail = form.email.trim().toLowerCase()
    const duplicate = customers.some(
      (customer) =>
        customer.email.trim().toLowerCase() === normalizedEmail &&
        customer.id !== editingCustomer?.id,
    )

    if (duplicate) {
      setFormError("A customer with this email address already exists.")
      return
    }

    setFormError("")
    try {
      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, form)
        toast.success("Customer updated successfully.")
      } else {
        await createCustomer(form)
        toast.success("Customer added successfully.")
      }

      setIsFormOpen(false)
      setEditingCustomer(null)
      setForm(emptyForm)
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Could not save the customer.")
    }
  }

  async function handleArchiveCustomer() {
    if (!customerToArchive) return

    try {
      await archiveCustomer(customerToArchive.id)
      if (viewingCustomerId === customerToArchive.id) setViewingCustomerId(null)
      toast.success("Customer archived. Its linked records and history were preserved.")
      setCustomerToArchive(null)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not archive the customer.")
    }
  }

  async function handleAddInteraction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!viewingCustomer || !interactionNote.trim()) return

    try {
      await addInteraction(viewingCustomer.id, {
        type: interactionType,
        note: interactionNote.trim(),
      })
      setInteractionNote("")
      toast.success("Interaction added to customer history.")
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not add the interaction.")
    }
  }

  async function handleImportLocalCustomers() {
    try {
      const result = await importLocalCustomers()
      toast.success(
        `Imported ${result.customersImported} customer(s) and ${result.interactionsImported} interaction(s) into your Nexora workspace.`,
      )
    } catch (cause) {
      toast.error(
        cause instanceof Error
          ? cause.message
          : "Customer import failed. Your browser copy was preserved.",
      )
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Customers</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage customer relationships and contact information.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {backendEnabled
              ? "Customer records are stored in your Nexora workspace."
              : "Local-only mode: customer data is saved in this browser on this device."}
          </p>
        </div>

        <Button disabled={!canWrite} onClick={openCreateForm}>
          <Plus size={16} />
          Add customer
        </Button>
      </div>

      {migrationRequired && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold">Existing browser customers need to be imported</p>
            <p className="mt-1 text-sm">
              Import your current customer records and interaction history into this workspace. A
              backup of the original browser data will be kept, and customer IDs used by Finance,
              Tasks and Documents will remain unchanged.
            </p>
          </div>
          <Button
            disabled={importing || loading}
            onClick={() => void handleImportLocalCustomers()}
            type="button"
          >
            {importing ? "Importing customers..." : "Import existing customers"}
          </Button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" onClick={() => void refresh()} type="button">
            Retry customer connection
          </Button>
        </div>
      )}

      {cacheWarning && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
        >
          {cacheWarning}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total customers</p>
              <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">
                {customers.length}
              </p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users size={19} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Active customers</p>
              <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">
                {activeCount}
              </p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <Building2 size={19} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Prospects</p>
              <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">
                {prospectCount}
              </p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <Users size={19} />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 overflow-hidden border-border py-0 shadow-none">
        <div className="flex flex-col justify-between gap-3 border-b border-border p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold text-foreground">Customer directory</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {loading
                ? "Loading workspace customers..."
                : `${filteredCustomers.length} of ${customers.length} customers`}
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative w-full sm:w-64">
              <Search
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label="Search customers"
                placeholder="Search customers..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="pl-9"
              />
            </div>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="All">All statuses</option>
              <option value="Active">Active</option>
              <option value="Prospect">Prospect</option>
              <option value="Inactive">Inactive</option>
              <option value="Archived">Archived</option>
            </select>
          </div>
        </div>

        {filteredCustomers.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <caption className="sr-only">Customer directory</caption>
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Customer
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Company
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Email
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Phone
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-border">
                {filteredCustomers.map((customer) => (
                  <tr key={customer.id} className="transition-colors hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div
                          aria-hidden="true"
                          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
                        >
                          {getInitials(customer.name)}
                        </div>
                        <span className="font-medium text-foreground">{customer.name}</span>
                      </div>
                    </td>

                    <td className="px-4 py-3 text-muted-foreground">{customer.company}</td>

                    <td className="px-4 py-3">
                      <a
                        href={`mailto:${customer.email}`}
                        className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      >
                        {customer.email}
                      </a>
                    </td>

                    <td className="px-4 py-3 text-muted-foreground">
                      {customer.phone ? (
                        <a href={`tel:${customer.phone}`} className="hover:text-foreground">
                          {customer.phone}
                        </a>
                      ) : (
                        "â€”"
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusStyles[customer.status]}`}
                      >
                        {customer.status}
                      </span>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`View ${customer.name}`}
                          onClick={() => {
                            setViewingCustomerId(customer.id)
                            setInteractionNote("")
                          }}
                        >
                          <Eye size={15} />
                        </Button>

                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Edit ${customer.name}`}
                          disabled={!canWrite}
                          onClick={() => openEditForm(customer)}
                        >
                          <Pencil size={15} />
                        </Button>

                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Archive ${customer.name}`}
                          disabled={!canWrite || customer.status === "Archived"}
                          onClick={() => setCustomerToArchive(customer)}
                        >
                          <Archive size={15} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col items-center px-5 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Users size={21} />
            </div>

            <h3 className="mt-4 font-semibold text-foreground">
              {customers.length === 0 ? "No customers yet" : "No customers match your filters"}
            </h3>

            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {customers.length === 0
                ? "Add your first customer to start building your customer directory."
                : "Try another search term or clear the status filter."}
            </p>

            {customers.length === 0 ? (
              <Button className="mt-5" disabled={!canWrite} onClick={openCreateForm}>
                <Plus size={15} />
                Add your first customer
              </Button>
            ) : (
              <Button
                className="mt-5"
                variant="outline"
                onClick={() => {
                  setSearchQuery("")
                  setStatusFilter("All")
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </Card>

      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="sm:max-w-[540px]">
          <DialogHeader>
            <DialogTitle>{editingCustomer ? "Edit customer" : "Add customer"}</DialogTitle>
            <DialogDescription>
              Enter the customer's contact information and relationship status.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveCustomer} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="customer-name" className="text-sm font-medium">
                Customer name
              </label>
              <Input
                id="customer-name"
                autoFocus
                autoComplete="name"
                required
                maxLength={100}
                value={form.name}
                onChange={(event) =>
                  setForm((current) => ({ ...current, name: event.target.value }))
                }
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="customer-company" className="text-sm font-medium">
                Company
              </label>
              <Input
                id="customer-company"
                autoComplete="organization"
                required
                maxLength={120}
                value={form.company}
                onChange={(event) =>
                  setForm((current) => ({ ...current, company: event.target.value }))
                }
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="customer-email" className="text-sm font-medium">
                  Email address
                </label>
                <Input
                  id="customer-email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={form.email}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, email: event.target.value }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="customer-phone" className="text-sm font-medium">
                  Phone number
                </label>
                <Input
                  id="customer-phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={40}
                  value={form.phone}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, phone: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="customer-status" className="text-sm font-medium">
                Status
              </label>
              <select
                id="customer-status"
                value={form.status}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    status: event.target.value as EditableCustomerStatus,
                  }))
                }
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="Prospect">Prospect</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            {formError && (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canWrite}>
                {editingCustomer ? "Save customer" : "Create customer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(customerToArchive)}
        onOpenChange={(open) => {
          if (!open) setCustomerToArchive(null)
        }}
      >
        <DialogContent className="sm:max-w-[430px]">
          <DialogHeader>
            <DialogTitle>Archive customer?</DialogTitle>
            <DialogDescription>
              {customerToArchive
                ? `${customerToArchive.name} will be marked as archived. Their details, linked records and interaction history will be preserved.`
                : "This customer will be archived."}
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomerToArchive(null)}>
              Cancel
            </Button>
            <Button onClick={() => void handleArchiveCustomer()}>Archive customer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(viewingCustomer)}
        onOpenChange={(open) => {
          if (!open) {
            setViewingCustomerId(null)
            setInteractionNote("")
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[620px]">
          {viewingCustomer && (
            <>
              <DialogHeader>
                <DialogTitle>{viewingCustomer.name}</DialogTitle>
                <DialogDescription>Customer profile and relationship history.</DialogDescription>
              </DialogHeader>

              <div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-muted-foreground">Company</p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {viewingCustomer.company}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Status</p>
                  <span
                    className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusStyles[viewingCustomer.status]}`}
                  >
                    {viewingCustomer.status}
                  </span>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Email</p>
                  <a
                    href={`mailto:${viewingCustomer.email}`}
                    className="mt-1 inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
                  >
                    <Mail size={14} />
                    {viewingCustomer.email}
                  </a>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Phone</p>
                  {viewingCustomer.phone ? (
                    <a
                      href={`tel:${viewingCustomer.phone}`}
                      className="mt-1 inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
                    >
                      <Phone size={14} />
                      {viewingCustomer.phone}
                    </a>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">Not provided</p>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <h3 className="font-semibold text-foreground">Interaction history</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Keep a record of important customer conversations and updates.
                  </p>
                </div>

                <form
                  onSubmit={handleAddInteraction}
                  className="space-y-3 rounded-lg border border-border p-3"
                >
                  <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
                    <div className="space-y-1">
                      <label htmlFor="interaction-type" className="text-xs font-medium">
                        Interaction type
                      </label>
                      <select
                        id="interaction-type"
                        value={interactionType}
                        onChange={(event) =>
                          setInteractionType(event.target.value as CustomerInteractionType)
                        }
                        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
                      >
                        <option value="Note">Note</option>
                        <option value="Call">Call</option>
                        <option value="Email">Email</option>
                        <option value="Meeting">Meeting</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="interaction-note" className="text-xs font-medium">
                        Interaction note
                      </label>
                      <Input
                        id="interaction-note"
                        required
                        maxLength={1000}
                        placeholder="Add a short summary..."
                        value={interactionNote}
                        onChange={(event) => setInteractionNote(event.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button type="submit" size="sm" disabled={!canWrite}>
                      Add interaction
                    </Button>
                  </div>
                </form>

                {viewingCustomer.interactions.length > 0 ? (
                  <ol aria-label="Interaction history" className="space-y-3">
                    {viewingCustomer.interactions.map((interaction) => (
                      <li key={interaction.id} className="border-l-2 border-primary/30 pl-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            {interaction.type}
                          </span>
                          <time
                            dateTime={interaction.createdAt}
                            className="text-[11px] text-muted-foreground"
                          >
                            {formatDate(interaction.createdAt)}
                          </time>
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">{interaction.note}</p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="rounded-lg bg-muted/40 px-4 py-5 text-center text-sm text-muted-foreground">
                    No interactions recorded yet.
                  </p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
