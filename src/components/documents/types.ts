export const documentCategories = [
  "Contracts",
  "Invoices",
  "Reports",
  "Policies",
  "Proposals",
  "Other",
] as const

export type DocumentCategory = (typeof documentCategories)[number]

export type DocumentActivityKind = "Uploaded" | "Updated" | "Archived" | "Restored" | "New version"

export type DocumentActivity = {
  id: string
  kind: DocumentActivityKind
  detail: string
  createdAt: string
}

export type DocumentVersion = {
  id: string
  fileName: string
  mimeType: string
  size: number
  uploadedAt: string
  blob: Blob | null
  storagePath?: string
  versionNumber?: number
}

export type DocumentRecord = {
  id: string
  name: string
  description: string
  fileName: string
  mimeType: string
  size: number
  blob: Blob | null
  source?: "local" | "cloud"
  organizationId?: string
  storagePath?: string
  folder: string
  category: DocumentCategory
  tags: string[]
  customerId: string
  taskId: string
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  versions: DocumentVersion[]
  activity: DocumentActivity[]
}

export type DocumentLinkOption = {
  id: string
  label: string
  secondary?: string
}
