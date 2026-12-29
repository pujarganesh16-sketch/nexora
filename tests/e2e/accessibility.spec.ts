import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

const routes = [
  { name: "landing page", path: "/" },
  { name: "dashboard", path: "/app" },
]

for (const route of routes) {
  test(`A11Y ${route.name} has no automated WCAG 2.1 A/AA violations`, async ({ page }) => {
    await page.goto(route.path)

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze()

    const summary = results.violations
      .map((violation) => {
        const affected = violation.nodes.length
        return `${violation.impact ?? "unknown"}: ${violation.id} â€” ${violation.help} (${affected} affected nodes)`
      })
      .join("\n")

    expect(results.violations, summary).toEqual([])
  })
}
