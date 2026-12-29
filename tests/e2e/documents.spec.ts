import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"

async function resetDocuments(page: import("@playwright/test").Page) {
  await page.goto("/")
  await page.evaluate(async () => {
    const request = indexedDB.open("nexora.documents.v1", 1)
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("documents")) {
          request.result.createObjectStore("documents", { keyPath: "id" })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    if (database.objectStoreNames.contains("documents")) {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction("documents", "readwrite")
        transaction.objectStore("documents").clear()
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    }
    database.close()
  })
  await page.goto("/app/documents")
  await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible()
}

async function uploadPdf(page: import("@playwright/test").Page, name = "Project Brief") {
  await page.getByRole("button", { name: "Upload document" }).click()
  await page.getByLabel("Choose a document file").setInputFiles({
    name: "project-brief.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% Nexora test document\n%%EOF"),
  })
  await page.getByLabel("Document name").fill(name)
  await page.getByLabel("Document tags").fill("project, renewal")
  await page.getByRole("button", { name: "Save document" }).click()
  await expect(page.getByRole("row", { name: new RegExp(name) })).toBeVisible()
}

test.describe("Documents module", () => {
  test.beforeEach(async ({ page }) => {
    await resetDocuments(page)
  })

  test("documents can be uploaded and persist after refresh", async ({ page }) => {
    await uploadPdf(page)
    await page.reload()
    await expect(page.getByRole("row", { name: /Project Brief/ })).toBeVisible()
    await expect(page.getByText("project-brief.pdf")).toBeVisible()
  })

  test("documents can be searched, edited and filtered", async ({ page }) => {
    await uploadPdf(page)
    await page.getByRole("button", { name: "Edit Project Brief" }).click()
    await page.getByLabel("Document name").fill("Renewal Agreement")
    await page.getByLabel("Document category").selectOption("Contracts")
    await page.getByRole("button", { name: "Save changes" }).click()

    await page.getByLabel("Search documents").fill("renewal")
    await expect(page.getByRole("row", { name: /Renewal Agreement/ })).toBeVisible()
    await page.getByLabel("Search documents").fill("")
    await page.getByLabel("Filter by category").selectOption("Contracts")
    await expect(page.getByRole("row", { name: /Renewal Agreement/ })).toBeVisible()
  })

  test("documents can be archived, restored and deleted with confirmation", async ({ page }) => {
    await uploadPdf(page)
    await page.getByRole("button", { name: "Archive Project Brief" }).click()
    await expect(page.getByRole("row", { name: /Project Brief/ })).toHaveCount(0)

    await page.getByLabel("Archived").check()
    await expect(page.getByRole("row", { name: /Project Brief/ })).toBeVisible()
    await page.getByRole("button", { name: "Restore Project Brief" }).click()
    await page.getByLabel("Archived").uncheck()
    await expect(page.getByRole("row", { name: /Project Brief/ })).toBeVisible()

    page.on("dialog", (dialog) => dialog.accept())
    await page.getByRole("button", { name: "Delete Project Brief" }).click()
    await expect(page.getByRole("row", { name: /Project Brief/ })).toHaveCount(0)
  })

  test("document details record activity and preserve previous versions", async ({ page }) => {
    await uploadPdf(page)
    await page.getByRole("button", { name: "Project Brief", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Version history" })).toBeVisible()
    await page.getByRole("button", { name: "New version" }).click()
    await page.getByLabel("Upload new document version").setInputFiles({
      name: "project-brief-v2.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n% Nexora version two\n%%EOF"),
    })
    await expect(page.getByText(/Version 1/)).toBeVisible()
    await expect(page.getByText("New version").first()).toBeVisible()
  })

  test("documents can be linked to existing customers and tasks", async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem(
        "nexora.customers.v1",
        JSON.stringify([
          {
            id: "customer-doc-1",
            name: "Maya Chen",
            company: "Northstar Studio",
            email: "maya@northstar.test",
            phone: "+1 555 0101",
            status: "Active",
            createdAt: "2026-12-25T00:00:00.000Z",
            interactions: [],
          },
        ]),
      )
      localStorage.setItem(
        "nexora.tasks.v1",
        JSON.stringify([
          {
            id: "task-doc-1",
            title: "Prepare onboarding pack",
            description: "Prepare the onboarding pack",
            priority: "Medium",
            status: "To Do",
            assignee: "Morgan",
            dueDate: "2026-12-31",
            customerId: "customer-doc-1",
            createdAt: "2026-12-25T00:00:00.000Z",
            updatedAt: "2026-12-25T00:00:00.000Z",
            activity: [],
          },
        ]),
      )
    })
    await page.reload()
    await page.getByRole("button", { name: "Upload document" }).click()
    await page.getByLabel("Choose a document file").setInputFiles({
      name: "onboarding-pack.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n% Nexora linked document\n%%EOF"),
    })
    await page.getByLabel("Document name").fill("Onboarding Pack")
    await page.getByLabel("Link customer").selectOption("customer-doc-1")
    await page.getByLabel("Link task").selectOption("task-doc-1")
    await page.getByRole("button", { name: "Save document" }).click()
    const row = page.getByRole("row", { name: /Onboarding Pack/ })
    await expect(row).toContainText("Maya Chen")
    await expect(row).toContainText("Prepare onboarding pack")
  })

  test("A11Y Documents module passes WCAG 2.1 A and AA automated checks", async ({ page }) => {
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze()
    expect(results.violations).toEqual([])
  })
})
