import { createSecureId } from "@/lib/secure-id"
import { useMemo, useState } from "react"
import type { SubmitEvent } from "react"
import { CheckCircle2, FileText, Plus, Receipt, Search, Trash2, Wallet } from "lucide-react"
import { toast } from "sonner"

import { useOptionalNexoraOrganization } from "@/components/auth/backend-shell"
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
import { dispatchWorkflowEvent } from "@/components/workflows/runtime"
import { invoiceCreatedEvent, invoiceStatusChangedEvent } from "@/components/workflows/events"

type Customer = {
  id: string
  name: string
  company: string
  email: string
}

type InvoiceStatus = "Draft" | "Sent" | "Paid"
type DisplayInvoiceStatus = InvoiceStatus | "Overdue"

type Invoice = {
  id: string
  number: string
  customerId: string
  customerName: string
  issueDate: string
  dueDate: string
  amount: number
  status: InvoiceStatus
  createdAt: string
  updatedAt?: string
}

type Expense = {
  id: string
  description: string
  category: string
  date: string
  amount: number
  createdAt: string
}

type InvoiceForm = {
  customerId: string
  issueDate: string
  dueDate: string
  amount: string
  status: InvoiceStatus
}

type ExpenseForm = {
  description: string
  category: string
  date: string
  amount: string
}

const CUSTOMER_STORAGE_KEY = "nexora.customers.v1"
const INVOICE_STORAGE_KEY = "nexora.finance.invoices.v1"
const EXPENSE_STORAGE_KEY = "nexora.finance.expenses.v1"

const moneyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
})

const invoiceStatusStyles: Record<DisplayInvoiceStatus, string> = {
  Draft: "border-slate-200 bg-slate-100 text-slate-700",
  Sent: "border-blue-200 bg-blue-50 text-blue-800",
  Paid: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Overdue: "border-rose-200 bg-rose-50 text-rose-800",
}

const expenseCategories = [
  "Operations",
  "Office supplies",
  "Travel",
  "Software",
  "Marketing",
  "Payroll",
  "Utilities",
  "Other",
]

function localDateString() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")

  return `${year}-${month}-${day}`
}

function addDays(dateString: string, days: number) {
  const date = new Date(`${dateString}T12:00:00`)
  date.setDate(date.getDate() + days)

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")

  return `${year}-${month}-${day}`
}

function formatMoney(amount: number) {
  return moneyFormatter.format(amount)
}

function formatDate(dateString: string) {
  const date = new Date(`${dateString}T12:00:00`)

  if (Number.isNaN(date.getTime())) return "Unknown date"

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date)
}

function createId() {
  return createSecureId("finance")
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isCustomer(value: unknown): value is Customer {
  if (!isObject(value)) return false

  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.company === "string" &&
    typeof value.email === "string"
  )
}

function isInvoice(value: unknown): value is Invoice {
  if (!isObject(value)) return false

  return (
    typeof value.id === "string" &&
    typeof value.number === "string" &&
    typeof value.customerId === "string" &&
    typeof value.customerName === "string" &&
    typeof value.issueDate === "string" &&
    typeof value.dueDate === "string" &&
    typeof value.amount === "number" &&
    Number.isFinite(value.amount) &&
    value.amount > 0 &&
    ["Draft", "Sent", "Paid"].includes(String(value.status)) &&
    typeof value.createdAt === "string"
  )
}

function isExpense(value: unknown): value is Expense {
  if (!isObject(value)) return false

  return (
    typeof value.id === "string" &&
    typeof value.description === "string" &&
    typeof value.category === "string" &&
    typeof value.date === "string" &&
    typeof value.amount === "number" &&
    Number.isFinite(value.amount) &&
    value.amount > 0 &&
    typeof value.createdAt === "string"
  )
}

function readStored<T>(key: string, validate: (value: unknown) => value is T): T[] {
  if (typeof window === "undefined") return []

  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return []

    const parsed: unknown = JSON.parse(raw)

    return Array.isArray(parsed) ? parsed.filter(validate) : []
  } catch {
    return []
  }
}

function readCustomers() {
  return readStored(CUSTOMER_STORAGE_KEY, isCustomer)
}

function getInvoiceStatus(invoice: Invoice, today: string): DisplayInvoiceStatus {
  if (invoice.status === "Sent" && invoice.dueDate < today) {
    return "Overdue"
  }

  return invoice.status
}

function getInvoiceNumber() {
  return `INV-${Date.now().toString().slice(-8)}`
}

function initialInvoiceForm(): InvoiceForm {
  const today = localDateString()

  return {
    customerId: "",
    issueDate: today,
    dueDate: addDays(today, 30),
    amount: "",
    status: "Draft",
  }
}

function initialExpenseForm(): ExpenseForm {
  return {
    description: "",
    category: "Operations",
    date: localDateString(),
    amount: "",
  }
}

export function FinanceModule() {
  const organizationId = useOptionalNexoraOrganization()?.activeMembership.organization_id ?? null
  const [customers] = useState<Customer[]>(readCustomers)
  const [invoices, setInvoices] = useState<Invoice[]>(() =>
    readStored(INVOICE_STORAGE_KEY, isInvoice),
  )
  const [expenses, setExpenses] = useState<Expense[]>(() =>
    readStored(EXPENSE_STORAGE_KEY, isExpense),
  )

  const [invoiceSearch, setInvoiceSearch] = useState("")
  const [invoiceFilter, setInvoiceFilter] = useState("All")

  const [invoiceDialogOpen, setInvoiceDialogOpen] = useState(false)
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false)
  const [expenseToDelete, setExpenseToDelete] = useState<Expense | null>(null)

  const [invoiceForm, setInvoiceForm] = useState<InvoiceForm>(initialInvoiceForm)
  const [expenseForm, setExpenseForm] = useState<ExpenseForm>(initialExpenseForm)
  const [invoiceError, setInvoiceError] = useState("")
  const [expenseError, setExpenseError] = useState("")

  function saveInvoices(nextInvoices: Invoice[]) {
    try {
      window.localStorage.setItem(INVOICE_STORAGE_KEY, JSON.stringify(nextInvoices))
      setInvoices(nextInvoices)
    } catch {
      toast.error("Unable to save invoice records in this browser.")
    }
  }

  function saveExpenses(nextExpenses: Expense[]) {
    try {
      window.localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(nextExpenses))
      setExpenses(nextExpenses)
    } catch {
      toast.error("Unable to save expense records in this browser.")
    }
  }

  const today = localDateString()

  const displayInvoices = useMemo(() => {
    const query = invoiceSearch.trim().toLowerCase()

    return invoices
      .filter((invoice) => {
        const status = getInvoiceStatus(invoice, today)

        const matchesSearch =
          !query || `${invoice.number} ${invoice.customerName}`.toLowerCase().includes(query)

        const matchesStatus = invoiceFilter === "All" || status === invoiceFilter

        return matchesSearch && matchesStatus
      })
      .sort((a, b) => b.issueDate.localeCompare(a.issueDate))
  }, [invoices, invoiceSearch, invoiceFilter, today])

  const recentExpenses = useMemo(
    () => [...expenses].sort((a, b) => b.date.localeCompare(a.date)),
    [expenses],
  )

  const totalInvoiced = invoices.reduce(
    (total, invoice) => (invoice.status === "Draft" ? total : total + invoice.amount),
    0,
  )

  const totalPaid = invoices.reduce(
    (total, invoice) => (invoice.status === "Paid" ? total + invoice.amount : total),
    0,
  )

  const totalOutstanding = invoices.reduce((total, invoice) => {
    const status = getInvoiceStatus(invoice, today)

    return status === "Sent" || status === "Overdue" ? total + invoice.amount : total
  }, 0)

  const overdueCount = invoices.filter(
    (invoice) => getInvoiceStatus(invoice, today) === "Overdue",
  ).length

  const totalExpenses = expenses.reduce((total, expense) => total + expense.amount, 0)

  function openInvoiceDialog() {
    setInvoiceForm(initialInvoiceForm())
    setInvoiceError("")
    setInvoiceDialogOpen(true)
  }

  function openExpenseDialog() {
    setExpenseForm(initialExpenseForm())
    setExpenseError("")
    setExpenseDialogOpen(true)
  }

  function createInvoice(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    const customer = customers.find((item) => item.id === invoiceForm.customerId)

    const amount = Number(invoiceForm.amount)

    if (!customer) {
      setInvoiceError("Select a valid customer before creating the invoice.")
      return
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      setInvoiceError("Enter an invoice amount greater than zero.")
      return
    }

    if (invoiceForm.dueDate < invoiceForm.issueDate) {
      setInvoiceError("The due date cannot be earlier than the issue date.")
      return
    }

    const invoice: Invoice = {
      id: createId(),
      number: getInvoiceNumber(),
      customerId: customer.id,
      customerName: customer.name,
      issueDate: invoiceForm.issueDate,
      dueDate: invoiceForm.dueDate,
      amount,
      status: invoiceForm.status,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    saveInvoices([invoice, ...invoices])
    void dispatchWorkflowEvent(
      invoiceCreatedEvent({
        invoiceId: invoice.id,
        status: invoice.status,
        amount: invoice.amount,
        customerAssociated: Boolean(customer.id),
      }),
      organizationId,
    ).catch((cause: unknown) =>
      toast.error(
        cause instanceof Error
          ? `Invoice saved, but its workflow event could not be sent: ${cause.message}`
          : "Invoice saved, but its workflow event could not be sent.",
      ),
    )
    setInvoiceDialogOpen(false)
    setInvoiceError("")
    toast.success("Invoice created successfully.")
  }

  function changeInvoiceStatus(invoiceId: string, status: InvoiceStatus) {
    const invoice = invoices.find((item) => item.id === invoiceId)
    const updatedAt = new Date().toISOString()
    saveInvoices(
      invoices.map((invoice) =>
        invoice.id === invoiceId ? { ...invoice, status, updatedAt } : invoice,
      ),
    )
    if (invoice) {
      void dispatchWorkflowEvent(
        invoiceStatusChangedEvent({
          invoiceId: invoice.id,
          status,
          amount: invoice.amount,
          customerAssociated: Boolean(invoice.customerId),
          updatedAt,
        }),
        organizationId,
      ).catch((cause: unknown) =>
        toast.error(
          cause instanceof Error
            ? `Invoice saved, but its workflow event could not be sent: ${cause.message}`
            : "Invoice saved, but its workflow event could not be sent.",
        ),
      )
    }

    toast.success(status === "Paid" ? "Payment recorded successfully." : "Invoice marked as sent.")
  }

  function createExpense(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    const amount = Number(expenseForm.amount)

    if (!Number.isFinite(amount) || amount <= 0) {
      setExpenseError("Enter an expense amount greater than zero.")
      return
    }

    const expense: Expense = {
      id: createId(),
      description: expenseForm.description.trim(),
      category: expenseForm.category,
      date: expenseForm.date,
      amount,
      createdAt: new Date().toISOString(),
    }

    saveExpenses([expense, ...expenses])
    setExpenseDialogOpen(false)
    setExpenseError("")
    toast.success("Expense recorded successfully.")
  }

  function deleteExpense() {
    if (!expenseToDelete) return

    saveExpenses(expenses.filter((expense) => expense.id !== expenseToDelete.id))

    setExpenseToDelete(null)
    toast.success("Expense removed.")
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Finance &amp; Invoicing
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Monitor invoices, payments, outstanding balances and business expenses.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Demonstration workspace · All amounts shown in INR · Data stored in this browser
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={openExpenseDialog}>
            <Plus size={15} />
            Add expense
          </Button>
          <Button onClick={openInvoiceDialog} disabled={customers.length === 0}>
            <Plus size={15} />
            New invoice
          </Button>
        </div>
      </div>

      {customers.length === 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          Add a customer before creating an invoice. Customer records are shared with your Customers
          module.{" "}
          <a href="/app/customers" className="font-semibold underline underline-offset-4">
            Open Customers
          </a>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total invoiced</p>
              <p className="mt-2 text-xl font-semibold text-foreground tabular-nums">
                {formatMoney(totalInvoiced)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">Excludes draft invoices</p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <FileText size={19} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Payments received</p>
              <p className="mt-2 text-xl font-semibold text-foreground tabular-nums">
                {formatMoney(totalPaid)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">Marked as paid</p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
              <CheckCircle2 size={19} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Outstanding</p>
              <p className="mt-2 text-xl font-semibold text-foreground tabular-nums">
                {formatMoney(totalOutstanding)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {overdueCount} overdue invoice{overdueCount === 1 ? "" : "s"}
              </p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Wallet size={19} />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border shadow-none">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Recorded expenses</p>
              <p className="mt-2 text-xl font-semibold text-foreground tabular-nums">
                {formatMoney(totalExpenses)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {expenses.length} expense record{expenses.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="flex size-10 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <Receipt size={19} />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 overflow-hidden border-border py-0 shadow-none">
        <div className="flex flex-col justify-between gap-3 border-b border-border p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold text-foreground">Invoice register</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {displayInvoices.length} of {invoices.length} invoices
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
                aria-label="Search invoices"
                placeholder="Search invoice or customer..."
                value={invoiceSearch}
                onChange={(event) => setInvoiceSearch(event.target.value)}
                className="pl-9"
              />
            </div>

            <select
              aria-label="Filter invoices by status"
              value={invoiceFilter}
              onChange={(event) => setInvoiceFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="All">All statuses</option>
              <option value="Draft">Draft</option>
              <option value="Sent">Sent</option>
              <option value="Overdue">Overdue</option>
              <option value="Paid">Paid</option>
            </select>
          </div>
        </div>

        {displayInvoices.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-212.5 text-left text-sm">
              <caption className="sr-only">Invoice register</caption>
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Invoice
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Customer
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Issue date
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Due date
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Amount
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
                {displayInvoices.map((invoice) => {
                  const status = getInvoiceStatus(invoice, today)

                  return (
                    <tr key={invoice.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium text-foreground">{invoice.number}</td>
                      <td className="px-4 py-3 text-muted-foreground">{invoice.customerName}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {formatDate(invoice.issueDate)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {formatDate(invoice.dueDate)}
                      </td>
                      <td className="px-4 py-3 font-medium text-foreground tabular-nums">
                        {formatMoney(invoice.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-medium ${invoiceStatusStyles[status]}`}
                        >
                          {status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          {invoice.status === "Draft" && (
                            <Button
                              size="sm"
                              variant="outline"
                              aria-label={`Mark invoice ${invoice.number} as sent`}
                              onClick={() => changeInvoiceStatus(invoice.id, "Sent")}
                            >
                              Mark sent
                            </Button>
                          )}

                          {(status === "Sent" || status === "Overdue") && (
                            <Button
                              size="sm"
                              aria-label={`Mark invoice ${invoice.number} as paid`}
                              onClick={() => changeInvoiceStatus(invoice.id, "Paid")}
                            >
                              Record payment
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col items-center px-5 py-12 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <FileText size={21} />
            </div>
            <h3 className="mt-4 font-semibold text-foreground">
              {invoices.length === 0 ? "No invoices yet" : "No invoices match your filters"}
            </h3>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {invoices.length === 0
                ? "Create an invoice linked to one of your customers."
                : "Try another search term or select a different status."}
            </p>
            {invoices.length === 0 && customers.length > 0 && (
              <Button className="mt-5" onClick={openInvoiceDialog}>
                <Plus size={15} />
                Create your first invoice
              </Button>
            )}
            {invoices.length > 0 && (
              <Button
                className="mt-5"
                variant="outline"
                onClick={() => {
                  setInvoiceSearch("")
                  setInvoiceFilter("All")
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </Card>

      <Card className="gap-0 overflow-hidden border-border py-0 shadow-none">
        <div className="flex flex-col justify-between gap-3 border-b border-border p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold text-foreground">Expense register</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Track operating costs and business expenditure.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={openExpenseDialog}>
            <Plus size={15} />
            Record expense
          </Button>
        </div>

        {recentExpenses.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-150 text-left text-sm">
              <caption className="sr-only">Business expense register</caption>
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Description
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Category
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Date
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Amount
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recentExpenses.map((expense) => (
                  <tr key={expense.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3 font-medium text-foreground">{expense.description}</td>
                    <td className="px-4 py-3 text-muted-foreground">{expense.category}</td>
                    <td className="px-4 py-3 text-muted-foreground">{formatDate(expense.date)}</td>
                    <td className="px-4 py-3 font-medium text-foreground tabular-nums">
                      {formatMoney(expense.amount)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete expense ${expense.description}`}
                        onClick={() => setExpenseToDelete(expense)}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col items-center px-5 py-10 text-center">
            <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Receipt size={20} />
            </div>
            <h3 className="mt-3 font-semibold text-foreground">No expenses recorded</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Start tracking your business expenditure.
            </p>
            <Button className="mt-4" variant="outline" onClick={openExpenseDialog}>
              <Plus size={15} />
              Add an expense
            </Button>
          </div>
        )}
      </Card>

      <Dialog open={invoiceDialogOpen} onOpenChange={setInvoiceDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-135">
          <DialogHeader>
            <DialogTitle>Create invoice</DialogTitle>
            <DialogDescription>
              Create a new invoice associated with an existing customer.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={createInvoice} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="invoice-customer" className="text-sm font-medium">
                Customer
              </label>
              <select
                id="invoice-customer"
                required
                value={invoiceForm.customerId}
                onChange={(event) =>
                  setInvoiceForm((current) => ({
                    ...current,
                    customerId: event.target.value,
                  }))
                }
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="">Select customer</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name} — {customer.company}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="invoice-issue-date" className="text-sm font-medium">
                  Issue date
                </label>
                <Input
                  id="invoice-issue-date"
                  type="date"
                  required
                  value={invoiceForm.issueDate}
                  onChange={(event) =>
                    setInvoiceForm((current) => ({
                      ...current,
                      issueDate: event.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="invoice-due-date" className="text-sm font-medium">
                  Due date
                </label>
                <Input
                  id="invoice-due-date"
                  type="date"
                  required
                  value={invoiceForm.dueDate}
                  onChange={(event) =>
                    setInvoiceForm((current) => ({
                      ...current,
                      dueDate: event.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="invoice-amount" className="text-sm font-medium">
                  Amount (INR)
                </label>
                <Input
                  id="invoice-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={invoiceForm.amount}
                  onChange={(event) =>
                    setInvoiceForm((current) => ({
                      ...current,
                      amount: event.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="invoice-status" className="text-sm font-medium">
                  Initial status
                </label>
                <select
                  id="invoice-status"
                  value={invoiceForm.status}
                  onChange={(event) =>
                    setInvoiceForm((current) => ({
                      ...current,
                      status: event.target.value as InvoiceStatus,
                    }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  <option value="Draft">Draft</option>
                  <option value="Sent">Sent</option>
                </select>
              </div>
            </div>

            {invoiceError && (
              <p role="alert" className="text-sm text-destructive">
                {invoiceError}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setInvoiceDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create invoice</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={expenseDialogOpen} onOpenChange={setExpenseDialogOpen}>
        <DialogContent className="sm:max-w-120">
          <DialogHeader>
            <DialogTitle>Record business expense</DialogTitle>
            <DialogDescription>
              Add expenditure to the workspace expense register.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={createExpense} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="expense-description" className="text-sm font-medium">
                Description
              </label>
              <Input
                id="expense-description"
                required
                maxLength={120}
                value={expenseForm.description}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
                placeholder="For example, office supplies"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="expense-category" className="text-sm font-medium">
                  Category
                </label>
                <select
                  id="expense-category"
                  value={expenseForm.category}
                  onChange={(event) =>
                    setExpenseForm((current) => ({
                      ...current,
                      category: event.target.value,
                    }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  {expenseCategories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="expense-date" className="text-sm font-medium">
                  Expense date
                </label>
                <Input
                  id="expense-date"
                  type="date"
                  required
                  value={expenseForm.date}
                  onChange={(event) =>
                    setExpenseForm((current) => ({
                      ...current,
                      date: event.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="expense-amount" className="text-sm font-medium">
                Amount (INR)
              </label>
              <Input
                id="expense-amount"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={expenseForm.amount}
                onChange={(event) =>
                  setExpenseForm((current) => ({
                    ...current,
                    amount: event.target.value,
                  }))
                }
              />
            </div>

            {expenseError && (
              <p role="alert" className="text-sm text-destructive">
                {expenseError}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setExpenseDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save expense</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(expenseToDelete)}
        onOpenChange={(open) => {
          if (!open) setExpenseToDelete(null)
        }}
      >
        <DialogContent className="sm:max-w-105">
          <DialogHeader>
            <DialogTitle>Delete expense?</DialogTitle>
            <DialogDescription>
              {expenseToDelete
                ? `Remove "${expenseToDelete.description}" from the expense register?`
                : "This expense will be removed."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExpenseToDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={deleteExpense}>
              Confirm delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
