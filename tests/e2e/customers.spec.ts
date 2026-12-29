import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"

type CustomerInput = {
  name: string
  company: string
  email: string
  phone?: string
  status?: "Active" | "Prospect" | "Inactive"
}

async function createCustomer(page: Page, customer: CustomerInput) {
  await page.getByRole("button", { name: "Add customer" }).click()

  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Customer name").fill(customer.name)
  await dialog.getByLabel("Company").fill(customer.company)
  await dialog.getByLabel("Email address").fill(customer.email)

  if (customer.phone) {
    await dialog.getByLabel("Phone number").fill(customer.phone)
  }

  if (customer.status) {
    await dialog.getByLabel("Status").selectOption(customer.status)
  }

  await dialog.getByRole("button", { name: "Create customer" }).click()
  await expect(page.getByRole("row", { name: new RegExp(customer.name) })).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await page.goto("/app/customers")
  await expect(page.getByRole("heading", { name: "Customers", exact: true })).toBeVisible()
})

test("customers can be created and persist after refresh", async ({ page }) => {
  await createCustomer(page, {
    name: "Maya Chen",
    company: "Northstar Studio",
    email: "maya@example.test",
    phone: "+1 555 0101",
    status: "Active",
  })

  await expect(page.getByText("1", { exact: true }).first()).toBeVisible()

  await page.reload()

  await expect(page.getByRole("row", { name: /Maya Chen.*Northstar Studio/ })).toBeVisible()
  await expect(page.getByText("maya@example.test")).toBeVisible()
})

test("customers can be searched and filtered by status", async ({ page }) => {
  await createCustomer(page, {
    name: "Sofia Patel",
    company: "Aster Labs",
    email: "sofia@example.test",
    status: "Active",
  })

  await createCustomer(page, {
    name: "Daniel Brooks",
    company: "Cedar Works",
    email: "daniel@example.test",
    status: "Prospect",
  })

  await page.getByRole("textbox", { name: "Search customers" }).fill("Sofia")

  await expect(page.getByRole("row", { name: /Sofia Patel/ })).toBeVisible()

  await expect(page.getByRole("row", { name: /Daniel Brooks/ })).toHaveCount(0)

  await page.getByRole("textbox", { name: "Search customers" }).fill("")

  await page.getByRole("combobox", { name: "Filter by status" }).selectOption("Prospect")

  await expect(page.getByRole("row", { name: /Daniel Brooks/ })).toBeVisible()

  await expect(page.getByRole("row", { name: /Sofia Patel/ })).toHaveCount(0)
})

test("customers can be edited and archived with confirmation", async ({ page }) => {
  await createCustomer(page, {
    name: "Leo Martin",
    company: "Summit Group",
    email: "leo@example.test",
  })

  await page.getByRole("button", { name: "Edit Leo Martin" }).click()

  const editDialog = page.getByRole("dialog")
  await expect(editDialog.getByRole("heading", { name: "Edit customer" })).toBeVisible()
  await editDialog.getByLabel("Customer name").fill("Leo Morgan")
  await editDialog.getByRole("button", { name: "Save customer" }).click()

  await expect(page.getByRole("row", { name: /Leo Morgan/ })).toBeVisible()

  await page.getByRole("button", { name: "Archive Leo Morgan" }).click()

  const confirmation = page.getByRole("dialog")
  await expect(confirmation.getByRole("heading", { name: "Archive customer?" })).toBeVisible()

  await confirmation.getByRole("button", { name: "Archive customer" }).click()

  await expect(page.getByRole("row", { name: /Leo Morgan.*Archived/ })).toBeVisible()
})

test("customer profiles store interaction history", async ({ page }) => {
  await createCustomer(page, {
    name: "Ava Patel",
    company: "Brightline Systems",
    email: "ava@example.test",
  })

  await page.getByRole("button", { name: "View Ava Patel" }).click()

  const profile = page.getByRole("dialog")
  await expect(profile.getByRole("heading", { name: "Ava Patel" })).toBeVisible()

  await profile.getByLabel("Interaction type").selectOption("Call")
  await profile.getByLabel("Interaction note").fill("Discussed the annual renewal.")
  await profile.getByRole("button", { name: "Add interaction" }).click()

  await expect(profile.getByText("Discussed the annual renewal.")).toBeVisible()

  await page.reload()

  await page.getByRole("button", { name: "View Ava Patel" }).click()

  const reopenedProfile = page.getByRole("dialog")
  await expect(reopenedProfile.getByText("Discussed the annual renewal.")).toBeVisible()
})

test("Customers module passes WCAG 2.1 A and AA automated checks", async ({ page }) => {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()

  expect(results.violations).toEqual([])
})
