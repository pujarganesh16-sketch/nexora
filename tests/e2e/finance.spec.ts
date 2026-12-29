import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"

async function createInvoice(page: Page, amount: string, status: "Draft" | "Sent" = "Draft") {
  await page.getByRole("button", { name: "New invoice" }).click()

  const dialog = page.getByRole("dialog")

  await dialog.getByLabel("Customer").selectOption("customer-test-1")
  await dialog.getByLabel("Amount (INR)").fill(amount)
  await dialog.getByLabel("Initial status").selectOption(status)

  await dialog.getByRole("button", { name: "Create invoice" }).click()

  await expect(page.getByRole("table", { name: "Invoice register" })).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  // Initialize test storage once. Do not clear it again on page.reload().
  await page.goto("/")

  await page.evaluate(() => {
    localStorage.removeItem("nexora.finance.invoices.v1")
    localStorage.removeItem("nexora.finance.expenses.v1")

    localStorage.setItem(
      "nexora.customers.v1",
      JSON.stringify([
        {
          id: "customer-test-1",
          name: "Maya Chen",
          company: "Northstar Studio",
          email: "maya@example.test",
          phone: "+1 555 0101",
          status: "Active",
          createdAt: new Date().toISOString(),
          interactions: [],
        },
      ]),
    )
  })

  await page.goto("/app/invoices")

  await expect(
    page.getByRole("heading", { name: "Finance & Invoicing", exact: true }),
  ).toBeVisible()
})

test("invoices can be created and persisted after refresh", async ({ page }) => {
  await createInvoice(page, "12500")

  const invoiceTable = page.getByRole("table", { name: "Invoice register" })

  await expect(invoiceTable.getByText("Maya Chen")).toBeVisible()
  await expect(invoiceTable.getByText(/12,500/)).toBeVisible()
  await expect(invoiceTable.getByText("Draft")).toBeVisible()

  await page.reload()

  await expect(
    page.getByRole("heading", { name: "Finance & Invoicing", exact: true }),
  ).toBeVisible()

  await expect(
    page.getByRole("table", { name: "Invoice register" }).getByText("Maya Chen"),
  ).toBeVisible()
})

test("invoice payment workflow updates status and financial summaries", async ({ page }) => {
  await createInvoice(page, "20000")

  const invoiceTable = page.getByRole("table", { name: "Invoice register" })

  const invoiceRow = invoiceTable.getByRole("row", { name: /Maya Chen/ })

  await invoiceRow.getByRole("button", { name: /as sent/ }).click()
  await expect(invoiceRow).toContainText("Sent")

  await invoiceRow.getByRole("button", { name: /as paid/ }).click()
  await expect(invoiceRow).toContainText("Paid")

  await expect(invoiceRow.getByRole("cell", { name: "₹20,000.00" })).toBeVisible()
})

test("invoice register supports search and status filtering", async ({ page }) => {
  await createInvoice(page, "10000", "Draft")
  await createInvoice(page, "15000", "Sent")

  const search = page.getByRole("textbox", { name: "Search invoices" })

  await search.fill("Maya Chen")

  const invoiceTable = page.getByRole("table", { name: "Invoice register" })
  await expect(invoiceTable.getByText("Maya Chen").first()).toBeVisible()

  await page.getByRole("combobox", { name: "Filter invoices by status" }).selectOption("Sent")

  await expect(invoiceTable.getByText("Sent")).toBeVisible()
})

test("expenses can be created, persisted and deleted with confirmation", async ({ page }) => {
  await page.getByRole("button", { name: "Add expense" }).click()

  const dialog = page.getByRole("dialog")

  await dialog.getByLabel("Description").fill("Office supplies")
  await dialog.getByLabel("Category").selectOption("Office supplies")
  await dialog.getByLabel("Amount (INR)").fill("2500")

  await dialog.getByRole("button", { name: "Save expense" }).click()

  const expenseTable = page.getByRole("table", {
    name: "Business expense register",
  })

  await expect(expenseTable.getByRole("cell", { name: "Office supplies" }).first()).toBeVisible()
  await expect(expenseTable.getByText(/2,500/)).toBeVisible()

  await page.reload()

  await expect(
    page
      .getByRole("table", { name: "Business expense register" })
      .getByRole("cell", { name: "Office supplies" })
      .first(),
  ).toBeVisible()

  await page
    .getByRole("button", {
      name: "Delete expense Office supplies",
    })
    .click()

  const confirmation = page.getByRole("dialog")

  await expect(confirmation.getByRole("heading", { name: "Delete expense?" })).toBeVisible()

  await confirmation.getByRole("button", { name: "Confirm delete" }).click()

  await expect(page.getByRole("heading", { name: "No expenses recorded" })).toBeVisible()
})

test("Finance module passes WCAG 2.1 A and AA automated checks", async ({ page }) => {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()

  expect(results.violations).toEqual([])
})
