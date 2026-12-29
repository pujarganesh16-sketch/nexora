import { useState } from "react"
import type { LucideIcon } from "lucide-react"
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  Check,
  ChevronRight,
  Clock3,
  FileCheck2,
  FileText,
  Menu,
  ShieldCheck,
  Users,
  Workflow,
  X,
  Zap,
} from "lucide-react"
import { Link, useNavigate } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

type Feature = {
  icon: LucideIcon
  title: string
  description: string
  label: string
}

const features: Feature[] = [
  {
    icon: Workflow,
    title: "Workflow automation",
    description:
      "Organise repeatable business processes into clear, manageable workflows with triggers, actions and review steps.",
    label: "OPERATIONS",
  },
  {
    icon: BrainCircuit,
    title: "AI business assistant",
    description:
      "Bring business context into one workspace and assist with everyday operational tasks.",
    label: "INTELLIGENCE",
  },
  {
    icon: FileCheck2,
    title: "Document processing",
    description:
      "Extract structured information from business documents and keep important details organised.",
    label: "DOCUMENTS",
  },
  {
    icon: Users,
    title: "Customer operations",
    description:
      "Keep customer records, onboarding information and related operational work together.",
    label: "CUSTOMERS",
  },
  {
    icon: ShieldCheck,
    title: "Human approvals",
    description:
      "Keep people involved in important decisions with review steps and visible approval status.",
    label: "CONTROL",
  },
  {
    icon: Activity,
    title: "Operational insights",
    description: "Give teams a clearer view of activity, outstanding work and workflow progress.",
    label: "VISIBILITY",
  },
]

const workflowSteps = [
  {
    number: "01",
    title: "Bring work together",
    description:
      "Organise documents, customer information, tasks and operational requests in one workspace.",
    icon: FileText,
  },
  {
    number: "02",
    title: "Structure the process",
    description: "Define the steps, rules and responsibilities that guide each business workflow.",
    icon: Workflow,
  },
  {
    number: "03",
    title: "Use AI assistance",
    description:
      "Apply AI to supported tasks such as document extraction and information organisation.",
    icon: BrainCircuit,
  },
  {
    number: "04",
    title: "Review and act",
    description: "Keep people in control of approvals, decisions and important business actions.",
    icon: Check,
  },
]

function Brand() {
  return (
    <Link to="/" className="inline-flex items-center gap-3">
      <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
        <span aria-hidden="true" className="inline-flex items-center justify-center font-semibold">
          N
        </span>
      </span>
      <span>
        <span className="block text-[18px] font-bold tracking-tight text-foreground">Nexora</span>
        <span className="block text-[9px] font-semibold tracking-[0.19em] text-muted-foreground uppercase">
          Business operations
        </span>
      </span>
    </Link>
  )
}

function ProductPreview() {
  return (
    <div className="relative mx-auto w-full max-w-[570px]">
      <Card className="relative overflow-hidden rounded-2xl border-border bg-card p-0 shadow-[0_8px_24px_-20px_rgba(23,37,52,0.2)]">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <span
                aria-hidden="true"
                className="inline-flex items-center justify-center font-semibold"
              >
                N
              </span>
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">Workspace overview</p>
              <p className="text-[10px] text-muted-foreground">Operational preview</p>
            </div>
          </div>
          <Badge className="border border-primary/20 bg-primary/10 text-[9px] text-primary hover:bg-primary/10">
            PREVIEW
          </Badge>
        </div>

        <CardContent className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: "Workflows", value: "24", icon: Workflow },
              { label: "Documents", value: "1,284", icon: FileText },
              { label: "For review", value: "08", icon: Clock3 },
              { label: "Tasks done", value: "186", icon: Check },
            ].map((item) => {
              const Icon = item.icon

              return (
                <div key={item.label} className="rounded-xl border border-border bg-muted/30 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-medium text-muted-foreground">
                      {item.label}
                    </span>
                    <Icon size={15} className="text-primary" />
                  </div>
                  <p className="mt-3 text-2xl font-bold tracking-tight text-foreground tabular-nums">
                    {item.value}
                  </p>
                </div>
              )
            })}
          </div>

          <div className="rounded-xl border border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-foreground">Workflow activity</p>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Illustrative activity visualization
                </p>
              </div>
              <Activity size={17} className="text-primary" />
            </div>

            <div className="mt-5 flex h-[105px] items-end gap-3">
              {[42, 64, 51, 81, 60, 94, 73, 86, 66, 90, 75, 98].map((height, index) => (
                <div key={index} className="flex h-full flex-1 items-end">
                  <div
                    className="w-full rounded-t-sm bg-primary/70"
                    style={{ height: `${height}%` }}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-foreground">Recent operational item</p>
              <Badge className="border border-amber-500/20 bg-amber-500/10 text-[9px] text-amber-700 hover:bg-amber-500/10">
                Review
              </Badge>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <FileCheck2 size={17} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold text-foreground">Invoice review</p>
                <p className="mt-1 text-[10px] text-muted-foreground">Example approval item</p>
              </div>
              <ArrowUpRight size={16} className="text-muted-foreground" />
            </div>
          </div>

          <p className="text-center text-[9px] text-muted-foreground">
            Sample interface · Demonstration data only
          </p>
        </CardContent>
      </Card>

      <div className="absolute top-24 -right-3 hidden rounded-xl border border-border bg-card p-3 shadow-[0_8px_24px_-20px_rgba(23,37,52,0.2)] sm:block">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-[#007a52]">
            <ShieldCheck size={15} />
          </span>
          <div>
            <p className="text-[10px] font-semibold text-foreground">Human review</p>
            <p className="text-[9px] text-muted-foreground">Approval stays visible</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function FeatureCard({ feature }: { feature: Feature }) {
  const Icon = feature.icon

  return (
    <Card className="group h-full gap-4 border-border bg-card py-6 shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-primary/30 hover:shadow-lg">
      <CardHeader className="px-6 pb-0">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
            <Icon size={20} />
          </div>
          <span className="text-[9px] font-semibold tracking-[0.13em] text-muted-foreground">
            {feature.label}
          </span>
        </div>
        <CardTitle className="text-[15px] font-semibold tracking-tight">{feature.title}</CardTitle>
        <CardDescription className="text-xs leading-relaxed">{feature.description}</CardDescription>
      </CardHeader>
      <CardContent className="px-6 pt-0">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
          Explore capability
          <ChevronRight size={14} />
        </span>
      </CardContent>
    </Card>
  )
}

function LandingPage() {
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)

  const closeMobile = () => setMobileOpen(false)

  const navItems = [
    { label: "Platform", href: "#platform" },
    { label: "Capabilities", href: "#capabilities" },
    { label: "How it works", href: "#how-it-works" },
    { label: "Principles", href: "#principles" },
  ]

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground">
      {/* Public website navigation */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/95">
        <div className="mx-auto flex h-[74px] max-w-[1240px] items-center justify-between gap-4 px-5 sm:px-7">
          <Brand />

          <nav className="hidden items-center gap-7 lg:flex">
            {navItems.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className="text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Button className="hidden sm:inline-flex" size="sm" onClick={() => navigate("/app")}>
              Open workspace
              <ArrowRight size={15} />
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen((value) => !value)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
            >
              {mobileOpen ? <X size={19} /> : <Menu size={19} />}
            </Button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-border bg-card px-5 py-4 lg:hidden">
            <nav className="mx-auto flex max-w-[1240px] flex-col gap-1">
              {navItems.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  onClick={closeMobile}
                  className="rounded-lg px-3 py-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {item.label}
                </a>
              ))}
              <Button
                className="mt-2 w-full"
                onClick={() => {
                  closeMobile()
                  navigate("/app")
                }}
              >
                Open workspace preview
                <ArrowRight size={15} />
              </Button>
            </nav>
          </div>
        )}
      </header>

      <main>
        {/* Hero */}
        <section id="platform" className="relative isolate scroll-mt-24">
          <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px] bg-[radial-gradient(ellipse_at_top,var(--color-primary)/10%,transparent_65%)]" />

          <div className="mx-auto grid max-w-[1240px] items-center gap-14 px-5 pt-16 pb-20 sm:px-7 sm:pt-24 lg:grid-cols-[1.02fr_0.98fr] lg:gap-12 lg:pt-24 lg:pb-28">
            <div>
              <Badge className="mb-7 gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-[10px] font-semibold tracking-wide text-primary hover:bg-primary/5">
                <span
                  aria-hidden="true"
                  className="inline-flex items-center justify-center font-semibold"
                >
                  N
                </span>
                A CONNECTED BUSINESS WORKSPACE
              </Badge>

              <h1 className="max-w-[680px] text-[42px] leading-[1.1] font-bold tracking-[-0.045em] text-foreground sm:text-[54px] lg:text-[64px]">
                Bring your business operations
                <span className="text-primary"> into focus.</span>
              </h1>

              <p className="mt-7 max-w-[570px] text-[14px] leading-[1.85] text-muted-foreground sm:text-[16px]">
                Organise workflows, documents, customers and everyday operational work in one
                thoughtfully designed workspace, with AI assistance and human review built into the
                experience.
              </p>

              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <Button
                  size="lg"
                  onClick={() => navigate("/app")}
                  className="h-12 rounded-xl px-6 shadow-lg shadow-primary/15"
                >
                  Explore the workspace
                  <ArrowRight size={17} />
                </Button>

                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => {
                    document.getElementById("how-it-works")?.scrollIntoView({
                      behavior: "smooth",
                    })
                  }}
                  className="h-12 rounded-xl px-6"
                >
                  See how it works
                  <ChevronRight size={17} />
                </Button>
              </div>

              <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3">
                {["One organised workspace", "Human-reviewed actions", "AI-assisted processes"].map(
                  (item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-2 text-[10px] font-medium text-muted-foreground"
                    >
                      <Check size={14} className="text-[#007a52]" />
                      {item}
                    </span>
                  ),
                )}
              </div>
            </div>

            <ProductPreview />
          </div>
        </section>

        {/* Platform categories */}
        <section className="border-y border-border bg-card/50">
          <div className="mx-auto max-w-[1240px] px-5 py-7 sm:px-7">
            <p className="mb-5 text-center text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
              One workspace across essential business operations
            </p>

            <div className="flex flex-wrap items-center justify-center gap-x-9 gap-y-5">
              {[
                { name: "Workflows", icon: Workflow },
                { name: "Documents", icon: FileText },
                { name: "Customers", icon: Users },
                { name: "Approvals", icon: ShieldCheck },
                { name: "AI assistance", icon: BrainCircuit },
              ].map((item) => {
                const Icon = item.icon

                return (
                  <div
                    key={item.name}
                    className="flex items-center gap-2 text-xs font-semibold text-muted-foreground"
                  >
                    <Icon size={16} className="text-primary" />
                    {item.name}
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="capabilities" className="scroll-mt-24 px-5 py-20 sm:px-7 sm:py-24">
          <div className="mx-auto max-w-[1240px]">
            <div className="mx-auto max-w-[640px] text-center">
              <Badge className="mb-4 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[9px] tracking-wider text-primary hover:bg-primary/5">
                THE PLATFORM
              </Badge>
              <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-[42px]">
                Everything connected.
                <span className="block text-primary">Work made clearer.</span>
              </h2>
              <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
                A modular platform concept designed to bring essential business operations together
                without making everyday work more complicated.
              </p>
            </div>

            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((feature) => (
                <FeatureCard key={feature.title} feature={feature} />
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          className="scroll-mt-24 border-y border-border bg-muted/30 px-5 py-20 sm:px-7 sm:py-24"
        >
          <div className="mx-auto max-w-[1240px]">
            <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
              <div>
                <Badge className="mb-4 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[9px] tracking-wider text-primary hover:bg-primary/5">
                  HOW IT WORKS
                </Badge>
                <h2 className="text-3xl leading-tight font-bold tracking-tight text-foreground sm:text-[40px]">
                  From scattered tasks to
                  <span className="text-primary"> structured operations.</span>
                </h2>
                <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
                  The idea is simple: organise the work, define the process, apply assistance where
                  useful, and keep people in control of important decisions.
                </p>

                <Button className="mt-8" onClick={() => navigate("/app")}>
                  Explore the product preview
                  <ArrowRight size={15} />
                </Button>
              </div>

              <div className="space-y-3">
                {workflowSteps.map((step) => {
                  const Icon = step.icon

                  return (
                    <div
                      key={step.number}
                      className="flex gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/30 sm:gap-5 sm:p-6"
                    >
                      <span className="pt-1 text-xs font-bold text-primary tabular-nums">
                        {step.number}
                      </span>

                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Icon size={19} />
                      </div>

                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
                        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                          {step.description}
                        </p>
                      </div>

                      <ChevronRight size={17} className="mt-1 shrink-0 text-muted-foreground" />
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Principles */}
        <section id="principles" className="scroll-mt-24 px-5 py-20 sm:px-7 sm:py-24">
          <div className="mx-auto grid max-w-[1240px] items-center gap-12 lg:grid-cols-2">
            <div>
              <Badge className="mb-4 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-[9px] tracking-wider text-primary hover:bg-primary/5">
                BUILT AROUND CLARITY
              </Badge>
              <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-[42px]">
                Automation should support people,
                <span className="text-primary"> not replace judgement.</span>
              </h2>
              <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
                Business operations need visibility and control. Nexora is being designed around
                understandable workflows, visible progress and human review for important actions.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {[
                {
                  icon: ShieldCheck,
                  title: "Human oversight",
                  text: "Important actions can include review and approval steps.",
                },
                {
                  icon: Activity,
                  title: "Clear activity",
                  text: "Make operational progress easier to understand.",
                },
                {
                  icon: Zap,
                  title: "Purposeful AI",
                  text: "Use assistance where it can support real work.",
                },
                {
                  icon: Workflow,
                  title: "Structured processes",
                  text: "Give repeatable work a consistent path.",
                },
              ].map((item) => {
                const Icon = item.icon

                return (
                  <Card key={item.title} className="gap-3 border-border bg-card p-5 shadow-sm">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Icon size={19} />
                    </div>
                    <CardTitle className="text-sm font-semibold">{item.title}</CardTitle>
                    <CardDescription className="text-xs leading-relaxed">
                      {item.text}
                    </CardDescription>
                  </Card>
                )
              })}
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="px-5 pb-20 sm:px-7 sm:pb-24">
          <div className="relative mx-auto max-w-[1240px] overflow-hidden rounded-3xl bg-[#111a2c] px-6 py-14 text-center text-white sm:px-12 sm:py-16">
            <div className="relative mx-auto max-w-[680px]">
              <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl border border-white/15 bg-white/10">
                <span
                  aria-hidden="true"
                  className="inline-flex items-center justify-center font-semibold"
                >
                  N
                </span>
              </div>

              <h2 className="text-3xl font-bold tracking-tight sm:text-[42px]">
                A clearer way to manage
                <span className="block text-[#aaaaff]">the work behind your business.</span>
              </h2>

              <p className="mx-auto mt-5 max-w-[530px] text-sm leading-relaxed text-slate-300">
                Explore the current product preview and see the direction of the Nexora business
                operations workspace.
              </p>

              <Button
                size="lg"
                onClick={() => navigate("/app")}
                className="mt-8 h-12 rounded-xl bg-white px-6 text-[#18213a] hover:bg-slate-100"
              >
                Open workspace preview
                <ArrowRight size={16} />
              </Button>

              <p className="mt-4 text-[10px] text-slate-400">
                Product preview · Demonstration data · Services not yet connected
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border bg-card/50 px-5 py-10 sm:px-7">
        <div className="mx-auto flex max-w-[1240px] flex-col justify-between gap-8 sm:flex-row sm:items-center">
          <div>
            <Brand />
            <p className="mt-3 max-w-[330px] text-[11px] leading-relaxed text-muted-foreground">
              A business operations platform concept focused on connected workflows, organised
              information and AI-assisted work.
            </p>
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-3 text-[11px] font-medium text-muted-foreground">
            <a href="#platform" className="hover:text-foreground">
              Platform
            </a>
            <a href="#capabilities" className="hover:text-foreground">
              Capabilities
            </a>
            <a href="#how-it-works" className="hover:text-foreground">
              How it works
            </a>
            <button
              type="button"
              onClick={() => navigate("/app")}
              className="hover:text-foreground"
            >
              Product preview
            </button>
          </div>
        </div>

        <div className="mx-auto mt-9 flex max-w-[1240px] flex-col justify-between gap-2 border-t border-border pt-5 text-[10px] text-muted-foreground sm:flex-row">
          <span>© 2026 Nexora. Product prototype.</span>
          <span>Brand name and product identity are provisional.</span>
        </div>
      </footer>
    </div>
  )
}

export default LandingPage
