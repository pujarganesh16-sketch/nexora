import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router"
import { describe, expect, it } from "vitest"
import App from "./App"

function RouteProbe() {
  const location = useLocation()

  return <output data-testid="current-route">{location.pathname}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RouteProbe />
      <App />
    </MemoryRouter>,
  )
}

function expectApplicationContent(container: HTMLElement, route: string) {
  expect(container.textContent?.replace(route, "").trim().length).toBeGreaterThan(0)
}

describe("Nexora application routes", () => {
  it("renders the landing page at the root route", () => {
    const { container } = renderAt("/")

    expect(screen.getByTestId("current-route")).toHaveTextContent(/^\/$/)
    expectApplicationContent(container, "/")
  })

  it("renders the dashboard route", () => {
    const { container } = renderAt("/app")

    expect(screen.getByTestId("current-route")).toHaveTextContent(/^\/app$/)
    expectApplicationContent(container, "/app")
  })

  it("redirects unknown routes to the landing page", async () => {
    const { container } = renderAt("/nexora-test-route-that-does-not-exist")

    await waitFor(() => {
      expect(screen.getByTestId("current-route")).toHaveTextContent(/^\/$/)
    })

    expectApplicationContent(container, "/")
  })
})
