import { expect, test } from "@playwright/test"

test("landing page loads without a browser runtime error", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))

  const response = await page.goto("/")
  expect(response?.ok()).toBeTruthy()
  await expect(page.locator("#root")).not.toBeEmpty()
  expect(errors).toEqual([])
})

test("dashboard route loads without a browser runtime error", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))

  const response = await page.goto("/app")
  expect(response?.ok()).toBeTruthy()
  await expect(page).toHaveURL(/\/app\/?$/)
  await expect(page.locator("#root")).not.toBeEmpty()
  expect(errors).toEqual([])
})

test("all dashboard modules have working navigation URLs", async ({ page }) => {
  const modules = [
    { group: "WORKSPACE", label: "Overview", path: "/app" },
    { group: "WORKSPACE", label: "AI Assistant", path: "/app/ai-assistant" },
    { group: "WORKSPACE", label: "Workflows", path: "/app/workflows" },
    { group: "WORKSPACE", label: "Documents", path: "/app/documents" },
    { group: "WORKSPACE", label: "Invoices", path: "/app/invoices" },
    { group: "WORKSPACE", label: "Customers", path: "/app/customers" },
    { group: "WORKSPACE", label: "Tasks", path: "/app/tasks" },
    { group: "MANAGEMENT", label: "Analytics", path: "/app/analytics" },
    { group: "MANAGEMENT", label: "Integrations", path: "/app/integrations" },
    { group: "MANAGEMENT", label: "Settings", path: "/app/settings" },
  ]

  await page.goto("/app")

  for (const module of modules) {
    const navigation = page.getByRole("navigation", {
      name: module.group,
    })

    await navigation
      .getByRole("link", {
        name: module.label,
        exact: true,
      })
      .click()

    await expect(page).toHaveURL(new RegExp(`${module.path}/?$`))

    if (module.label !== "Overview") {
      const expectedHeading =
        module.label === "Invoices"
          ? "Finance & Invoicing"
          : module.label === "Tasks"
            ? "Tasks & Operations"
            : module.label === "Workflows"
              ? "Workflow Automation"
              : module.label

      await expect(page.getByRole("heading", { name: expectedHeading, exact: true })).toBeVisible()
    }
  }
})

test("direct module URLs survive refresh", async ({ page }) => {
  await page.goto("/app/invoices")

  await expect(
    page.getByRole("heading", { name: "Finance & Invoicing", exact: true }),
  ).toBeVisible()

  await page.reload()

  await expect(page).toHaveURL(/\/app\/invoices$/)
  await expect(
    page.getByRole("heading", { name: "Finance & Invoicing", exact: true }),
  ).toBeVisible()
})

test("browser back and forward work between modules", async ({ page }) => {
  await page.goto("/app")

  await page
    .getByRole("navigation", { name: "WORKSPACE" })
    .getByRole("link", { name: "Customers", exact: true })
    .click()

  await expect(page).toHaveURL(/\/app\/customers$/)

  await page
    .getByRole("navigation", { name: "MANAGEMENT" })
    .getByRole("link", { name: "Analytics", exact: true })
    .click()

  await expect(page).toHaveURL(/\/app\/analytics$/)

  await page.goBack()
  await expect(page).toHaveURL(/\/app\/customers$/)

  await page.goForward()
  await expect(page).toHaveURL(/\/app\/analytics$/)
})

test("unknown dashboard modules redirect to overview", async ({ page }) => {
  await page.goto("/app/unknown-module")
  await expect(page).toHaveURL(/\/app\/?$/)
  await expect(page.locator("#root")).not.toBeEmpty()
})

test("unknown application routes redirect to landing page", async ({ page }) => {
  await page.goto("/nexora-test-route-that-does-not-exist")
  await expect(page).toHaveURL("http://127.0.0.1:5173/")
  await expect(page.locator("#root")).not.toBeEmpty()
})
