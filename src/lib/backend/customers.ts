import { customerInputSchema } from "./schemas"
import type { CustomerInput } from "./schemas"
import { getSupabaseClient } from "./client"

export type BackendCustomerStatus = "prospect" | "active" | "inactive" | "archived"

export type CustomerInteractionType = "Call" | "Email" | "Meeting" | "Note"

export type CustomerInteractionRecord = {
  id: string
  type: CustomerInteractionType
  note: string
  createdAt: string
}

export type CustomerRecord = {
  id: string
  organizationId: string
  name: string
  company: string
  email: string
  phone: string
  status: BackendCustomerStatus
  notes: string
  createdAt: string
  updatedAt: string
  interactions: CustomerInteractionRecord[]
}

export type CustomerInteractionInput = {
  type: CustomerInteractionType
  note: string
}

export type LegacyCustomerRecord = {
  id: string
  name: string
  company: string
  email: string
  phone: string
  status: "Active" | "Prospect" | "Inactive" | "Archived"
  createdAt: string
  interactions: Array<{
    id: string
    type: CustomerInteractionType
    note: string
    createdAt: string
  }>
}

export type CustomerImportResult = {
  customersImported: number
  interactionsImported: number
  idMap: Record<string, string>
}

type CustomerRow = {
  id: string
  organization_id: string
  name: string
  company: string | null
  email: string | null
  phone: string | null
  status: string
  notes: string | null
  created_at: string
  updated_at: string
}

type ActivityEventRow = {
  id: string
  organization_id: string
  actor_id: string | null
  entity_type: string
  entity_id: string | null
  action: string
  metadata: unknown
  created_at: string
}

const CUSTOMER_COLUMNS =
  "id, organization_id, name, company, email, phone, status, notes, created_at, updated_at"

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function createUuid(): string {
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

  throw new Error("Secure UUID generation is unavailable. This operation was not performed.")
}

function assertOrganizationId(organizationId: string): void {
  if (!isUuid(organizationId)) {
    throw new Error("A valid active organization ID is required.")
  }
}

function toBackendStatus(status: string): BackendCustomerStatus {
  switch (status.toLowerCase()) {
    case "active":
      return "active"
    case "inactive":
      return "inactive"
    case "archived":
      return "archived"
    default:
      return "prospect"
  }
}

function normalizeCustomerInput(input: CustomerInput) {
  return customerInputSchema.parse(input)
}

function toCustomerRecord(
  row: CustomerRow,
  interactions: CustomerInteractionRecord[] = [],
): CustomerRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    company: row.company ?? "",
    email: row.email ?? "",
    phone: row.phone ?? "",
    status: toBackendStatus(row.status),
    notes: row.notes ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    interactions,
  }
}

function toInteraction(event: ActivityEventRow): CustomerInteractionRecord | null {
  const metadata = isObject(event.metadata) ? event.metadata : {}

  const type = metadata.type
  const note = metadata.note
  const interactionId = metadata.interactionId
  const createdAt = metadata.createdAt

  if (!["Call", "Email", "Meeting", "Note"].includes(String(type)) || typeof note !== "string") {
    return null
  }

  return {
    id: typeof interactionId === "string" ? interactionId : event.id,
    type: type as CustomerInteractionType,
    note,
    createdAt: typeof createdAt === "string" ? createdAt : event.created_at,
  }
}

function safeTimestamp(value: string, fallback: string): string {
  const parsed = Date.parse(value)

  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback
}

async function getActorId(): Promise<string | null> {
  const { data, error } = await getSupabaseClient().auth.getUser()

  if (error) throw error

  return data.user?.id ?? null
}

async function customerExists(organizationId: string, customerId: string): Promise<boolean> {
  const { data, error } = await getSupabaseClient()
    .from("customers")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", customerId)
    .maybeSingle()

  if (error) throw error

  return Boolean(data)
}

/**
 * Lists customers and their interaction history for one organization.
 * Both queries are explicitly organization-scoped; RLS remains the
 * database-level security boundary.
 */
export async function listCustomers(organizationId: string): Promise<CustomerRecord[]> {
  assertOrganizationId(organizationId)

  const client = getSupabaseClient()

  const { data: customerData, error: customerError } = await client
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .eq("organization_id", organizationId)
    .order("name", { ascending: true })

  if (customerError) throw customerError

  const rows = (customerData ?? []) as unknown as CustomerRow[]

  if (rows.length === 0) return []

  const customerIds = rows.map((row) => row.id)

  const { data: activityData, error: activityError } = await client
    .from("activity_events")
    .select("id, organization_id, actor_id, entity_type, entity_id, action, metadata, created_at")
    .eq("organization_id", organizationId)
    .eq("entity_type", "customer")
    .in("entity_id", customerIds)
    .order("created_at", { ascending: false })

  if (activityError) throw activityError

  const events = (activityData ?? []) as unknown as ActivityEventRow[]
  const interactionsByCustomer = new Map<string, CustomerInteractionRecord[]>()

  for (const event of events) {
    if (!event.entity_id) continue

    const interaction = toInteraction(event)
    if (!interaction) continue

    const existing = interactionsByCustomer.get(event.entity_id) ?? []
    existing.push(interaction)
    interactionsByCustomer.set(event.entity_id, existing)
  }

  return rows.map((row) => toCustomerRecord(row, interactionsByCustomer.get(row.id) ?? []))
}

/**
 * Creates a customer in the active organization.
 */
export async function createCustomer(
  organizationId: string,
  input: CustomerInput,
): Promise<CustomerRecord> {
  assertOrganizationId(organizationId)

  const values = normalizeCustomerInput(input)
  const actorId = await getActorId()

  const now = new Date().toISOString()

  const { data, error } = await getSupabaseClient()
    .from("customers")
    .insert({
      organization_id: organizationId,
      name: values.name,
      company: values.company || null,
      email: values.email || null,
      phone: values.phone || null,
      status: values.status,
      notes: values.notes || null,
      created_by: actorId,
      created_at: now,
      updated_at: now,
    })
    .select(CUSTOMER_COLUMNS)
    .single()

  if (error) throw error

  return toCustomerRecord(data as unknown as CustomerRow)
}

/**
 * Updates a customer without changing its organization or ID.
 * Omitting notes leaves the existing database notes untouched.
 */
export async function updateCustomer(
  organizationId: string,
  customerId: string,
  input: CustomerInput,
): Promise<CustomerRecord> {
  assertOrganizationId(organizationId)

  if (!isUuid(customerId)) {
    throw new Error("A valid Supabase customer ID is required.")
  }

  const values = normalizeCustomerInput(input)

  const updateValues: Record<string, unknown> = {
    name: values.name,
    company: values.company || null,
    email: values.email || null,
    phone: values.phone || null,
    status: values.status,
    updated_at: new Date().toISOString(),
  }

  if (input.notes !== undefined) {
    updateValues.notes = values.notes || null
  }

  const { data, error } = await getSupabaseClient()
    .from("customers")
    .update(updateValues)
    .eq("organization_id", organizationId)
    .eq("id", customerId)
    .select(CUSTOMER_COLUMNS)
    .maybeSingle()

  if (error) throw error
  if (!data) {
    throw new Error("Customer was not found in the active organization.")
  }

  return toCustomerRecord(data as unknown as CustomerRow)
}

/**
 * Archives rather than deletes a customer.
 * This preserves invoice restrictions, linked records, and history.
 */
export async function archiveCustomer(organizationId: string, customerId: string): Promise<void> {
  assertOrganizationId(organizationId)

  if (!isUuid(customerId)) {
    throw new Error("A valid Supabase customer ID is required.")
  }

  const { data, error } = await getSupabaseClient()
    .from("customers")
    .update({
      status: "archived",
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("id", customerId)
    .select("id")
    .maybeSingle()

  if (error) throw error
  if (!data) {
    throw new Error("Customer was not found in the active organization.")
  }
}

/**
 * Adds an interaction to activity_events.
 * The interaction ID is stored in metadata for safe import deduplication.
 */
export async function addCustomerInteraction(
  organizationId: string,
  customerId: string,
  input: CustomerInteractionInput,
): Promise<CustomerInteractionRecord> {
  assertOrganizationId(organizationId)

  if (!isUuid(customerId)) {
    throw new Error("A valid Supabase customer ID is required.")
  }

  if (!["Call", "Email", "Meeting", "Note"].includes(input.type)) {
    throw new Error("Choose a valid customer interaction type.")
  }

  const note = input.note.trim()

  if (!note || note.length > 1000) {
    throw new Error("Interaction notes must contain 1 to 1000 characters.")
  }

  if (!(await customerExists(organizationId, customerId))) {
    throw new Error("Customer was not found in the active organization.")
  }

  const actorId = await getActorId()
  const interaction: CustomerInteractionRecord = {
    id: createUuid(),
    type: input.type,
    note,
    createdAt: new Date().toISOString(),
  }

  const { error } = await getSupabaseClient()
    .from("activity_events")
    .insert({
      id: interaction.id,
      organization_id: organizationId,
      actor_id: actorId,
      entity_type: "customer",
      entity_id: customerId,
      action: "customer_interaction_added",
      metadata: {
        interactionId: interaction.id,
        type: interaction.type,
        note: interaction.note,
        createdAt: interaction.createdAt,
        source: "customers_module",
      },
      created_at: interaction.createdAt,
    })

  if (error) throw error

  return interaction
}

function legacyStatusToBackend(status: LegacyCustomerRecord["status"]): BackendCustomerStatus {
  switch (status) {
    case "Active":
      return "active"
    case "Inactive":
      return "inactive"
    case "Archived":
      return "archived"
    default:
      return "prospect"
  }
}

function isInteractionIdKnown(
  known: Map<string, Set<string>>,
  customerId: string,
  interactionId: string,
): boolean {
  return known.get(customerId)?.has(interactionId) ?? false
}

/**
 * Imports browser customer records into one organization.
 *
 * The caller supplies and persists the legacy-ID map using onIdMapped.
 * Existing customer records are never overwritten.
 * Existing interactions are deduplicated by their original interaction ID.
 * A retry after a partial failure can safely resume the import.
 */
export async function importLegacyCustomers(
  organizationId: string,
  legacyCustomers: LegacyCustomerRecord[],
  existingIdMap: Record<string, string> = {},
  onIdMapped?: (legacyId: string, remoteId: string) => void,
): Promise<CustomerImportResult> {
  assertOrganizationId(organizationId)

  if (legacyCustomers.length === 0) {
    return {
      customersImported: 0,
      interactionsImported: 0,
      idMap: { ...existingIdMap },
    }
  }

  const client = getSupabaseClient()
  const actorId = await getActorId()
  const now = new Date().toISOString()
  const idMap = { ...existingIdMap }

  const { data: customerData, error: customerError } = await client
    .from("customers")
    .select("id")
    .eq("organization_id", organizationId)

  if (customerError) throw customerError

  const existingCustomerIds = new Set((customerData ?? []).map((row) => String(row.id)))

  const { data: eventData, error: eventError } = await client
    .from("activity_events")
    .select("id, entity_id, action, metadata, created_at")
    .eq("organization_id", organizationId)
    .eq("entity_type", "customer")

  if (eventError) throw eventError

  const knownInteractions = new Map<string, Set<string>>()

  for (const event of eventData ?? []) {
    const entityId = event.entity_id as string | null
    if (!entityId) continue

    const metadata = isObject(event.metadata) ? event.metadata : {}

    const interactionId = metadata.interactionId

    if (typeof interactionId !== "string") continue

    const existing = knownInteractions.get(entityId) ?? new Set<string>()
    existing.add(interactionId)
    knownInteractions.set(entityId, existing)
  }

  let customersImported = 0
  let interactionsImported = 0

  for (const legacy of legacyCustomers) {
    if (!legacy.id || !legacy.name.trim()) {
      throw new Error("A legacy customer is missing its ID or name. Import stopped.")
    }

    let remoteId = idMap[legacy.id] ?? (isUuid(legacy.id) ? legacy.id : createUuid())

    if (!isUuid(remoteId)) {
      remoteId = createUuid()
    }

    if (idMap[legacy.id] !== remoteId) {
      idMap[legacy.id] = remoteId
      onIdMapped?.(legacy.id, remoteId)
    }

    if (!existingCustomerIds.has(remoteId)) {
      const values = customerInputSchema.parse({
        name: legacy.name,
        company: legacy.company ?? "",
        email: legacy.email ?? "",
        phone: legacy.phone ?? "",
        status: legacyStatusToBackend(legacy.status),
      })

      const createdAt = safeTimestamp(legacy.createdAt, now)

      const payload = {
        id: remoteId,
        organization_id: organizationId,
        name: values.name,
        company: values.company || null,
        email: values.email || null,
        phone: values.phone || null,
        status: values.status,
        notes: null,
        created_by: actorId,
        created_at: createdAt,
        updated_at: now,
      }

      let { error: insertError } = await client.from("customers").insert(payload)

      if (insertError?.code === "23505") {
        // A UUID collision outside this organization must not cause a
        // legacy customer to be silently associated with another tenant.
        const { data: collision, error: collisionError } = await client
          .from("customers")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("id", remoteId)
          .maybeSingle()

        if (collisionError) throw collisionError

        if (collision) {
          existingCustomerIds.add(remoteId)
          insertError = null
        } else {
          remoteId = createUuid()
          idMap[legacy.id] = remoteId
          onIdMapped?.(legacy.id, remoteId)

          const retryPayload = {
            ...payload,
            id: remoteId,
          }

          const retry = await client.from("customers").insert(retryPayload)

          insertError = retry.error
        }
      }

      if (insertError) throw insertError

      existingCustomerIds.add(remoteId)
      customersImported += 1
    }

    const knownForCustomer = knownInteractions.get(remoteId) ?? new Set<string>()

    for (const interaction of legacy.interactions ?? []) {
      if (!interaction.id || !interaction.note.trim()) continue

      if (isInteractionIdKnown(knownInteractions, remoteId, interaction.id)) {
        continue
      }

      const createdAt = safeTimestamp(interaction.createdAt, now)

      const { error: interactionError } = await client.from("activity_events").insert({
        organization_id: organizationId,
        actor_id: actorId,
        entity_type: "customer",
        entity_id: remoteId,
        action: "customer_interaction_imported",
        metadata: {
          interactionId: interaction.id,
          type: interaction.type,
          note: interaction.note,
          createdAt,
          source: "legacy_local_storage",
        },
        created_at: createdAt,
      })

      if (interactionError) throw interactionError

      knownForCustomer.add(interaction.id)
      interactionsImported += 1
    }

    knownInteractions.set(remoteId, knownForCustomer)
  }

  return {
    customersImported,
    interactionsImported,
    idMap,
  }
}
