import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "nexora.customers.v1",
      JSON.stringify([
        {
          id: "customer-1",
          name: "Acme Ltd",
          company: "Acme",
          email: "ops@acme.test",
          phone: "5550100",
          status: "Active",
          createdAt: "2026-12-25T00:00:00.000Z",
          interactions: [],
        },
      ]),
    )
  })
})

test("creates and persists tasks and records customer-linked activity", async ({ page }) => {
  await page.goto("/app/tasks")
  await page.getByRole("button", { name: "New task" }).click()
  await page.getByLabel("Title").fill("Quarterly operations review")
  await page.getByLabel("Description").fill("Prepare the quarterly review pack")
  await page.getByLabel("Priority", { exact: true }).selectOption("High")
  await page.getByLabel("Assignee", { exact: true }).fill("Morgan")
  await page.getByLabel("Due date", { exact: true }).fill("2026-12-31")
  await page.getByLabel("Linked customer", { exact: true }).selectOption("customer-1")
  await page.getByRole("button", { name: "Create task" }).click()

  await expect(page.getByText("Quarterly operations review").first()).toBeVisible()
  await page.reload()
  await expect(page.getByText("Quarterly operations review").first()).toBeVisible()
  await page.getByRole("button", { name: "View Quarterly operations review" }).click()
  await expect(page.getByText("Status changed").or(page.getByText("Created")).first()).toBeVisible()
  await expect(page.getByRole("dialog").getByText(/Acme Ltd/)).toBeVisible()
})

test("edits, filters and deletes tasks", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "nexora.tasks.v1",
      JSON.stringify([
        {
          id: "task-1",
          title: "Urgent customer follow-up",
          description: "Call the customer",
          priority: "Urgent",
          status: "To Do",
          assignee: "Morgan",
          dueDate: "2026-12-31",
          customerId: "customer-1",
          createdAt: "2026-12-25T00:00:00.000Z",
          updatedAt: "2026-12-25T00:00:00.000Z",
          activity: [
            {
              id: "activity-1",
              type: "Created",
              detail: "Task created",
              createdAt: "2026-12-25T00:00:00.000Z",
            },
          ],
        },
      ]),
    )
  })
  await page.goto("/app/tasks")
  await page.getByLabel("Filter by priority").selectOption("Urgent")
  await expect(page.getByText("Urgent customer follow-up")).toBeVisible()
  await page.getByRole("button", { name: "Edit Urgent customer follow-up" }).click()
  await page.getByLabel("Title", { exact: true }).fill("Urgent customer follow-up updated")
  await page.getByLabel("Status", { exact: true }).selectOption("Completed")
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Urgent customer follow-up updated")).toBeVisible()
  await page.getByRole("button", { name: "Delete Urgent customer follow-up updated" }).click()
  await page.getByRole("button", { name: "Delete task" }).click()
  await expect(page.getByText("No tasks found")).toBeVisible()
})

test("tasks workspace has no automated WCAG 2.1 A/AA violations", async ({ page }) => {
  await page.goto("/app/tasks")
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(results.violations).toEqual([])
})
