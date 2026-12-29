import { documentCategories, type DocumentRecord } from "./types"

const DATABASE_NAME = "nexora.documents.v1"
const DATABASE_VERSION = 1
const STORE_NAME = "documents"

let databasePromise: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("This browser does not support IndexedDB."))
  }

  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)

      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "id" })
        }
      }

      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => {
          database.close()
          databasePromise = undefined
        }
        resolve(database)
      }

      request.onerror = () => {
        databasePromise = undefined
        reject(request.error ?? new Error("Unable to open the document library."))
      }

      request.onblocked = () => {
        databasePromise = undefined
        reject(
          new Error(
            "The document library is busy in another tab. Close other Nexora tabs and retry.",
          ),
        )
      }
    })
  }

  return databasePromise
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("The document request failed."))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("The document transaction failed."))
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("The document transaction was cancelled."))
  })
}

export function isDocumentRecord(value: unknown): value is DocumentRecord {
  if (!value || typeof value !== "object") return false
  const record = value as Partial<DocumentRecord>
  const isBlob = (candidate: unknown): candidate is Blob =>
    typeof Blob !== "undefined" && candidate instanceof Blob

  return (
    typeof record.id === "string" &&
    record.id.length > 0 &&
    typeof record.name === "string" &&
    typeof record.description === "string" &&
    typeof record.fileName === "string" &&
    typeof record.mimeType === "string" &&
    typeof record.size === "number" &&
    record.size >= 0 &&
    isBlob(record.blob) &&
    typeof record.folder === "string" &&
    documentCategories.includes(record.category as (typeof documentCategories)[number]) &&
    Array.isArray(record.tags) &&
    record.tags.every((tag) => typeof tag === "string") &&
    typeof record.customerId === "string" &&
    typeof record.taskId === "string" &&
    typeof record.createdAt === "string" &&
    typeof record.updatedAt === "string" &&
    (record.archivedAt === null || typeof record.archivedAt === "string") &&
    Array.isArray(record.versions) &&
    record.versions.every(
      (version) =>
        typeof version.id === "string" &&
        typeof version.fileName === "string" &&
        typeof version.mimeType === "string" &&
        typeof version.size === "number" &&
        typeof version.uploadedAt === "string" &&
        isBlob(version.blob),
    ) &&
    Array.isArray(record.activity) &&
    record.activity.every(
      (item) =>
        typeof item.id === "string" &&
        typeof item.kind === "string" &&
        typeof item.detail === "string" &&
        typeof item.createdAt === "string",
    )
  )
}

export async function listDocuments(): Promise<DocumentRecord[]> {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readonly")
  const done = transactionDone(transaction)
  const rows = await requestResult<unknown[]>(transaction.objectStore(STORE_NAME).getAll())
  await done

  return rows.filter(isDocumentRecord).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function saveDocument(record: DocumentRecord): Promise<void> {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  const done = transactionDone(transaction)
  transaction.objectStore(STORE_NAME).put(record)
  await done
}

export async function removeDocument(id: string): Promise<void> {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  const done = transactionDone(transaction)
  transaction.objectStore(STORE_NAME).delete(id)
  await done
}

export function createDocumentId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID()
  }
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}
