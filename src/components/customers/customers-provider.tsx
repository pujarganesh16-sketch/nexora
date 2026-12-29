import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"

import {
  addCustomerInteraction as addBackendCustomerInteraction,
  archiveCustomer as archiveBackendCustomer,
  createCustomer as createBackendCustomer,
  importLegacyCustomers,
  listCustomers as listBackendCustomers,
  updateCustomer as updateBackendCustomer,
  type BackendCustomerStatus,
  type CustomerInteractionInput,
  type CustomerRecord as BackendCustomerRecord,
  type LegacyCustomerRecord,
} from "@/lib/backend/customers"
import { backendConfigured } from "@/lib/backend/client"

export type CustomerStatus = "Active" | "Prospect" | "Inactive" | "Archived"
export type EditableCustomerStatus = Exclude<CustomerStatus, "Archived">
export type CustomerInteractionType = "Call" | "Email" | "Meeting" | "Note"

export type CustomerInteraction = {
  id: string
  type: CustomerInteractionType
  note: string
  createdAt: string
}

export type Customer = {
  id: string
  name: string
  company: string
  email: string
  phone: string
  status: CustomerStatus
  createdAt: string
  interactions: CustomerInteraction[]
}

export type CustomerDraft = {
  name: string
  company: string
  email: string
  phone: string
  status: EditableCustomerStatus
}

type CustomerImportSummary = {
  customersImported: number
  interactionsImported: number
}

type CustomerContextValue = {
  customers: Customer[]
  loading: boolean
  error: string | null
  cacheWarning: string | null
  backendEnabled: boolean
  migrationRequired: boolean
  importing: boolean
  canWrite: boolean
  refresh: () => Promise<void>
  importLocalCustomers: () => Promise<CustomerImportSummary>
  createCustomer: (input: CustomerDraft) => Promise<void>
  updateCustomer: (customerId: string, input: CustomerDraft) => Promise<void>
  archiveCustomer: (customerId: string) => Promise<void>
  addInteraction: (customerId: string, input: CustomerInteractionInput) => Promise<void>
  resolveBackendCustomerId: (customerId: string) => string | null
}

const CUSTOMER_STORAGE_KEY = "nexora.customers.v1"
const CustomerContext = createContext<CustomerContextValue | null>(null)

const statusToBackend: Record<EditableCustomerStatus, BackendCustomerStatus> = {
  Active: "active",
  Prospect: "prospect",
  Inactive: "inactive",
}

const statusFromBackend: Record<BackendCustomerStatus, CustomerStatus> = {
  active: "Active",
  prospect: "Prospect",
  inactive: "Inactive",
  archived: "Archived",
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }

  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("")
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join("-")
  }

  throw new Error("Secure customer ID generation is unavailable. No customer was created.")
}

function isCustomerInteraction(value: unknown): value is CustomerInteraction {
  if (typeof value !== "object" || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === "string" &&
    typeof item.note === "string" &&
    typeof item.createdAt === "string" &&
    ["Call", "Email", "Meeting", "Note"].includes(String(item.type))
  )
}

function isCustomer(value: unknown): value is Customer {
  if (typeof value !== "object" || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    typeof item.company === "string" &&
    typeof item.email === "string" &&
    typeof item.phone === "string" &&
    typeof item.createdAt === "string" &&
    ["Active", "Prospect", "Inactive", "Archived"].includes(String(item.status)) &&
    Array.isArray(item.interactions) &&
    item.interactions.every(isCustomerInteraction)
  )
}

function sortCustomers(records: Customer[]): Customer[] {
  return [...records].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  )
}

type LocalSnapshot = {
  raw: string | null
  customers: Customer[]
  valid: boolean
}

function readLocalSnapshot(): LocalSnapshot {
  if (typeof window === "undefined") return { raw: null, customers: [], valid: true }

  try {
    const raw = window.localStorage.getItem(CUSTOMER_STORAGE_KEY)
    if (raw === null) return { raw: null, customers: [], valid: true }

    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { raw, customers: [], valid: false }

    const customers = parsed.filter(isCustomer)
    return {
      raw,
      customers: sortCustomers(customers),
      valid: customers.length === parsed.length,
    }
  } catch {
    return { raw: null, customers: [], valid: false }
  }
}

function idMapStorageKey(organizationId: string): string {
  return `nexora.customers.id-map.v1.${organizationId}`
}

function migrationStorageKey(organizationId: string): string {
  return `nexora.customers.migration.v1.${organizationId}`
}

function backupStorageKey(organizationId: string): string {
  return `nexora.customers.backup.v1.${organizationId}`
}

function readIdMap(organizationId: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(idMapStorageKey(organizationId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}

    const result: Record<string, string> = {}
    for (const [legacyId, remoteId] of Object.entries(parsed)) {
      if (typeof remoteId === "string" && isUuid(remoteId)) result[legacyId] = remoteId
    }
    return result
  } catch {
    throw new Error(
      "The saved customer ID mapping could not be read. No customer data was changed.",
    )
  }
}

function writeIdMap(organizationId: string, value: Record<string, string>): void {
  window.localStorage.setItem(idMapStorageKey(organizationId), JSON.stringify(value))
}

function preserveLocalBackup(organizationId: string, raw: string | null): void {
  if (raw === null) return
  const key = backupStorageKey(organizationId)
  if (window.localStorage.getItem(key) !== null) return
  window.localStorage.setItem(key, JSON.stringify({ createdAt: new Date().toISOString(), raw }))
}

function persistLocalCustomers(customers: Customer[]): void {
  window.localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(sortCustomers(customers)))
}

function toLocalCustomer(record: BackendCustomerRecord, localId: string = record.id): Customer {
  return {
    id: localId,
    name: record.name,
    company: record.company,
    email: record.email,
    phone: record.phone,
    status: statusFromBackend[record.status],
    createdAt: record.createdAt,
    interactions: record.interactions,
  }
}

function mapRemoteCustomers(
  records: BackendCustomerRecord[],
  idMap: Record<string, string>,
): Customer[] {
  const reverseMap = new Map<string, string>()
  for (const [legacyId, remoteId] of Object.entries(idMap)) {
    reverseMap.set(remoteId, legacyId)
  }
  return sortCustomers(
    records.map((record) => toLocalCustomer(record, reverseMap.get(record.id) ?? record.id)),
  )
}

function mergeCustomers(remote: Customer[], local: Customer[]): Customer[] {
  const merged = new Map<string, Customer>()
  for (const customer of local) merged.set(customer.id, customer)
  // Cloud records take precedence when the same legacy/local ID is already present.
  for (const customer of remote) merged.set(customer.id, customer)
  return sortCustomers(Array.from(merged.values()))
}

function toLegacyCustomer(customer: Customer): LegacyCustomerRecord {
  return {
    id: customer.id,
    name: customer.name,
    company: customer.company,
    email: customer.email,
    phone: customer.phone,
    status: customer.status,
    createdAt: customer.createdAt,
    interactions: customer.interactions,
  }
}

function toCustomerInput(input: CustomerDraft) {
  return {
    name: input.name.trim(),
    company: input.company.trim(),
    email: input.email.trim(),
    phone: input.phone.trim(),
    status: statusToBackend[input.status],
  }
}

export function CustomersProvider({
  organizationId,
  children,
}: {
  organizationId: string | null
  children: ReactNode
}) {
  const backendEnabled = backendConfigured && Boolean(organizationId)
  const [customers, setCustomers] = useState<Customer[]>(() => readLocalSnapshot().customers)
  const [loading, setLoading] = useState(backendEnabled)
  const [error, setError] = useState<string | null>(null)
  const [cacheWarning, setCacheWarning] = useState<string | null>(null)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [importing, setImporting] = useState(false)
  const [idMap, setIdMap] = useState<Record<string, string>>({})

  const refresh = useCallback(async () => {
    if (!backendEnabled || !organizationId) {
      const snapshot = readLocalSnapshot()
      setCustomers(snapshot.customers)
      setMigrationRequired(false)
      setError(
        snapshot.valid
          ? null
          : "The local customer data is invalid or unreadable. It has not been overwritten.",
      )
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const snapshot = readLocalSnapshot()
      if (!snapshot.valid) {
        throw new Error(
          "The local customer data is invalid or unreadable. It has not been overwritten.",
        )
      }

      const savedIdMap = readIdMap(organizationId)
      const remoteRecords = await listBackendCustomers(organizationId)
      const remoteCustomers = mapRemoteCustomers(remoteRecords, savedIdMap)
      const remoteIds = new Set(remoteRecords.map((record) => record.id))
      const migrationMarked =
        window.localStorage.getItem(migrationStorageKey(organizationId)) !== null
      const hasUnmappedLocalRecords = snapshot.customers.some((customer) => {
        const remoteId = savedIdMap[customer.id] ?? customer.id
        return !remoteIds.has(remoteId)
      })
      const needsImport =
        snapshot.customers.length > 0 && (!migrationMarked || hasUnmappedLocalRecords)

      setIdMap(savedIdMap)
      setMigrationRequired(needsImport)
      setCustomers(
        needsImport ? mergeCustomers(remoteCustomers, snapshot.customers) : remoteCustomers,
      )

      if (!needsImport) {
        try {
          if (!migrationMarked) {
            window.localStorage.setItem(
              migrationStorageKey(organizationId),
              new Date().toISOString(),
            )
          }
          persistLocalCustomers(remoteCustomers)
          setCacheWarning(null)
        } catch {
          setCacheWarning(
            "Cloud customer data loaded, but the local compatibility cache could not be refreshed. Finance, Tasks or Documents may show outdated customer labels on this device.",
          )
        }
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to load customers from the Nexora workspace.",
      )
      const snapshot = readLocalSnapshot()
      setCustomers(snapshot.customers)
      setMigrationRequired(snapshot.customers.length > 0)
    } finally {
      setLoading(false)
    }
  }, [backendEnabled, organizationId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const importLocalCustomers = useCallback(async (): Promise<CustomerImportSummary> => {
    if (!backendEnabled || !organizationId) {
      throw new Error("A connected Nexora workspace is required to import customers.")
    }
    if (loading || importing) {
      throw new Error(
        "Customer data is still loading or importing. Please try again after it finishes.",
      )
    }

    setImporting(true)
    setError(null)
    try {
      const snapshot = readLocalSnapshot()
      if (!snapshot.valid) {
        throw new Error(
          "The local customer data is invalid or unreadable. Import stopped without changing it.",
        )
      }

      preserveLocalBackup(organizationId, snapshot.raw)

      if (snapshot.customers.length === 0) {
        window.localStorage.setItem(migrationStorageKey(organizationId), new Date().toISOString())
        setMigrationRequired(false)
        await refresh()
        return { customersImported: 0, interactionsImported: 0 }
      }

      let currentIdMap = readIdMap(organizationId)
      const result = await importLegacyCustomers(
        organizationId,
        snapshot.customers.map(toLegacyCustomer),
        currentIdMap,
        (legacyId, remoteId) => {
          currentIdMap = { ...currentIdMap, [legacyId]: remoteId }
          writeIdMap(organizationId, currentIdMap)
          setIdMap(currentIdMap)
        },
      )
      currentIdMap = result.idMap

      const remoteRecords = await listBackendCustomers(organizationId)
      const remoteCustomers = mapRemoteCustomers(remoteRecords, currentIdMap)
      persistLocalCustomers(remoteCustomers)
      window.localStorage.setItem(migrationStorageKey(organizationId), new Date().toISOString())

      setIdMap(currentIdMap)
      setCustomers(remoteCustomers)
      setMigrationRequired(false)
      setCacheWarning(null)
      return {
        customersImported: result.customersImported,
        interactionsImported: result.interactionsImported,
      }
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Customer import failed. Existing browser data was preserved."
      setError(message)
      throw cause instanceof Error ? cause : new Error(message)
    } finally {
      setImporting(false)
      setLoading(false)
    }
  }, [backendEnabled, importing, loading, organizationId, refresh])

  const assertWritable = useCallback(() => {
    if (loading) throw new Error("Customers are still loading. Please try again.")
    if (error)
      throw new Error("The customer connection is not ready. Refresh the customer list first.")
    if (migrationRequired)
      throw new Error(
        "Import the existing browser customers before editing cloud customer records.",
      )
  }, [error, loading, migrationRequired])

  const updateLocalState = useCallback(
    (next: Customer[]) => {
      const sorted = sortCustomers(next)
      if (backendEnabled) {
        setCustomers(sorted)
        try {
          persistLocalCustomers(sorted)
          setCacheWarning(null)
        } catch {
          setCacheWarning(
            "The change was saved in Nexora cloud, but the local compatibility cache could not be updated. Linked customer labels in other modules may be stale on this device.",
          )
        }
        return
      }

      persistLocalCustomers(sorted)
      setCustomers(sorted)
    },
    [backendEnabled],
  )

  const createCustomer = useCallback(
    async (input: CustomerDraft) => {
      assertWritable()
      if (backendEnabled && organizationId) {
        const record = await createBackendCustomer(organizationId, toCustomerInput(input))
        const customer = toLocalCustomer(record)
        updateLocalState([...customers, customer])
        return
      }

      const customer: Customer = {
        id: createId(),
        name: input.name.trim(),
        company: input.company.trim(),
        email: input.email.trim(),
        phone: input.phone.trim(),
        status: input.status,
        createdAt: new Date().toISOString(),
        interactions: [],
      }
      updateLocalState([...customers, customer])
    },
    [assertWritable, backendEnabled, customers, organizationId, updateLocalState],
  )

  const updateCustomer = useCallback(
    async (customerId: string, input: CustomerDraft) => {
      assertWritable()
      if (backendEnabled && organizationId) {
        const remoteId = idMap[customerId] ?? customerId
        if (!isUuid(remoteId))
          throw new Error("Import this customer before updating it in the Nexora workspace.")
        const record = await updateBackendCustomer(organizationId, remoteId, toCustomerInput(input))
        const existing = customers.find((customer) => customer.id === customerId)
        const updated = {
          ...toLocalCustomer(record, customerId),
          interactions: existing?.interactions ?? [],
        }
        updateLocalState(
          customers.map((customer) => (customer.id === customerId ? updated : customer)),
        )
        return
      }

      updateLocalState(
        customers.map((customer) =>
          customer.id === customerId
            ? {
                ...customer,
                ...input,
                name: input.name.trim(),
                company: input.company.trim(),
                email: input.email.trim(),
                phone: input.phone.trim(),
              }
            : customer,
        ),
      )
    },
    [assertWritable, backendEnabled, customers, idMap, organizationId, updateLocalState],
  )

  const archiveCustomer = useCallback(
    async (customerId: string) => {
      assertWritable()
      if (backendEnabled && organizationId) {
        const remoteId = idMap[customerId] ?? customerId
        if (!isUuid(remoteId))
          throw new Error("Import this customer before archiving it in the Nexora workspace.")
        await archiveBackendCustomer(organizationId, remoteId)
      }

      updateLocalState(
        customers.map((customer) =>
          customer.id === customerId ? { ...customer, status: "Archived" } : customer,
        ),
      )
    },
    [assertWritable, backendEnabled, customers, idMap, organizationId, updateLocalState],
  )

  const addInteraction = useCallback(
    async (customerId: string, input: CustomerInteractionInput) => {
      assertWritable()
      if (backendEnabled && organizationId) {
        const remoteId = idMap[customerId] ?? customerId
        if (!isUuid(remoteId))
          throw new Error("Import this customer before adding cloud interaction history.")
        const interaction = await addBackendCustomerInteraction(organizationId, remoteId, input)
        updateLocalState(
          customers.map((customer) =>
            customer.id === customerId
              ? { ...customer, interactions: [interaction, ...customer.interactions] }
              : customer,
          ),
        )
        return
      }

      const interaction: CustomerInteraction = {
        id: createId(),
        type: input.type,
        note: input.note.trim(),
        createdAt: new Date().toISOString(),
      }
      updateLocalState(
        customers.map((customer) =>
          customer.id === customerId
            ? { ...customer, interactions: [interaction, ...customer.interactions] }
            : customer,
        ),
      )
    },
    [assertWritable, backendEnabled, customers, idMap, organizationId, updateLocalState],
  )

  const resolveBackendCustomerId = useCallback(
    (customerId: string): string | null => {
      if (!customerId) return null
      const remoteId = idMap[customerId] ?? customerId
      return isUuid(remoteId) ? remoteId : null
    },
    [idMap],
  )

  const value = useMemo<CustomerContextValue>(
    () => ({
      customers,
      loading,
      error,
      cacheWarning,
      backendEnabled,
      migrationRequired,
      importing,
      canWrite: !loading && !error && !migrationRequired && !importing,
      resolveBackendCustomerId,
      refresh,
      importLocalCustomers,
      createCustomer,
      updateCustomer,
      archiveCustomer,
      addInteraction,
    }),
    [
      customers,
      loading,
      error,
      cacheWarning,
      backendEnabled,
      migrationRequired,
      importing,
      refresh,
      importLocalCustomers,
      createCustomer,
      updateCustomer,
      archiveCustomer,
      addInteraction,
      resolveBackendCustomerId,
    ],
  )

  return (
    <CustomerContext.Provider value={value}>
      {backendEnabled && loading ? (
        <main role="status" className="grid min-h-[60vh] place-items-center px-4">
          <p className="text-sm text-muted-foreground">Loading your customer workspace...</p>
        </main>
      ) : (
        children
      )}
    </CustomerContext.Provider>
  )
}

// oxlint-disable-next-line react/only-export-components
export function useCustomers(): CustomerContextValue {
  const context = useContext(CustomerContext)
  if (!context) {
    throw new Error("useCustomers must be used inside CustomersProvider.")
  }
  return context
}
