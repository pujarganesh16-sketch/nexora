import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

test("creates, enables, tests and records a workflow", async ({ page }) => {
  await page.goto("/app/workflows")
  await page.getByRole("button", { name: "Create workflow" }).click()
  await page.getByLabel("Name").fill("Urgent task automation")
  await page.getByLabel("Workflow trigger").selectOption("Task created")
  await page.getByLabel("Description").fill("Records urgent task creation")
  await page.getByRole("button", { name: "Add condition" }).click()
  await page.getByLabel("Condition field 1").selectOption("taskPriority")
  await page.getByLabel("Condition operator 1").selectOption("is")
  await page.getByLabel("Condition value 1").fill("Urgent")
  await page.getByRole("button", { name: "Add action" }).click()
  await page.getByRole("button", { name: "Create workflow" }).click()

  await expect(page.getByText("Urgent task automation").first()).toBeVisible()
  await page.getByRole("button", { name: "Test Urgent task automation" }).click()
  await page.getByRole("button", { name: "History Urgent task automation" }).click()
  await expect(page.getByText("Success").first()).toBeVisible()
})

test("supports workflow templates and duplicate/delete management", async ({ page }) => {
  await page.goto("/app/workflows")
  await page.getByRole("button", { name: "Use template" }).first().click()
  await page.getByRole("button", { name: "Create workflow" }).click()
  await expect(page.getByText("Urgent tasks need review").first()).toBeVisible()
  await page.getByRole("button", { name: "Duplicate Urgent tasks need review" }).click()
  await expect(page.getByText("Urgent tasks need review Copy").first()).toBeVisible()
  await page.getByRole("button", { name: "Delete Urgent tasks need review", exact: true }).click()
  await page.getByRole("button", { name: "Delete workflow" }).click()
})

test("workflow workspace has no automated WCAG 2.1 A/AA violations", async ({ page }) => {
  await page.goto("/app/workflows")
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(results.violations).toEqual([])
})
