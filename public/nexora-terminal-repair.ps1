$ErrorActionPreference = 'Stop'
Set-Location 'C:\Users\pujar\business-operations-platform'

Write-Host "`n========== NEXORA CONTROLLED SONARQUBE REPAIR ==========" -ForegroundColor Cyan

# Protect the current project state. Existing untracked Documents work is allowed
# and will not be touched; modified/staged tracked files cause a safe stop.
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not read Git branch.' }
if ($branch -ne 'feat/workflow-automation') {
    throw "Expected branch feat/workflow-automation; found '$branch'. No files changed."
}

$trackedChanges = @(git status --porcelain=v1 | Where-Object { $_.Substring(0,2) -ne '??' })
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect Git status.' }
if ($trackedChanges.Count -gt 0) {
    $trackedChanges | ForEach-Object { Write-Host $_ -ForegroundColor Yellow }
    throw 'Tracked or staged changes already exist. Preserve and inspect them before applying this repair.'
}

$root = (Resolve-Path '.').Path
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$state = @{}

function Load-SourceFile([string]$RelativePath, [switch]$AllowMissing) {
    if ($state.ContainsKey($RelativePath)) { return $state[$RelativePath] }
    $fullPath = Join-Path $root $RelativePath
    if (!(Test-Path -LiteralPath $fullPath)) {
        if ($AllowMissing) {
            $entry = [pscustomobject]@{ Path=$fullPath; Text=''; NewLine="`r`n"; Exists=$false }
            $state[$RelativePath] = $entry
            return $entry
        }
        throw "Required source file not found: $RelativePath"
    }
    $raw = [System.IO.File]::ReadAllText($fullPath, [System.Text.Encoding]::UTF8)
    $newline = if ($raw.Contains("`r`n")) { "`r`n" } else { "`n" }
    $entry = [pscustomobject]@{
        Path = $fullPath
        Text = $raw.Replace("`r`n", "`n")
        NewLine = $newline
        Exists = $true
    }
    $state[$RelativePath] = $entry
    return $entry
}

function Replace-ExactOnce([string]$RelativePath, [string]$Old, [string]$New, [string]$Description) {
    $entry = Load-SourceFile $RelativePath
    $count = [regex]::Matches($entry.Text, [regex]::Escape($Old)).Count
    if ($count -ne 1) { throw "Patch '$Description' expected exactly one match in $RelativePath; found $count. No files have been written." }
    $entry.Text = $entry.Text.Replace($Old, $New)
}

function Replace-RegexOnce([string]$RelativePath, [string]$Pattern, [string]$Replacement, [string]$Description) {
    $entry = Load-SourceFile $RelativePath
    $regex = [regex]::new($Pattern)
    $count = $regex.Matches($entry.Text).Count
    if ($count -ne 1) { throw "Patch '$Description' expected exactly one match in $RelativePath; found $count. No files have been written." }
    $replacementEvaluator = [System.Text.RegularExpressions.MatchEvaluator]{ param($match) return $Replacement }
    $entry.Text = $regex.Replace($entry.Text, $replacementEvaluator, 1)
}

function Add-SecureIdImport([string]$RelativePath) {
    $entry = Load-SourceFile $RelativePath
    $import = 'import { createSecureId } from "@/lib/secure-id"'
    if (!$entry.Text.Contains($import)) {
        $entry.Text = $import + "`n" + $entry.Text
    }
}

# Inspect the required source files before preparing any changes.
$required = @(
    'src/components/finance/finance-module.tsx',
    'src/components/tasks/persistence.ts',
    'src/components/tasks/tasks-module.tsx',
    'src/components/workflows/engine.ts',
    'src/components/workflows/persistence.ts',
    'src/components/workflows/runtime.ts',
    'src/components/workflows/workflows-module.tsx',
    'src/Dashboard.tsx'
)
foreach ($file in $required) { [void](Load-SourceFile $file) }
[void](Load-SourceFile '.github/workflows/quality.yml' -AllowMissing)

# Create a shared cryptographically secure ID utility. It intentionally fails
# closed if secure browser randomness is unavailable; it never falls back to Math.random().
$secureId = @'
export function createSecureId(prefix?: string): string {
  const cryptoApi = globalThis.crypto

  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("Secure random number generation is unavailable in this environment.")
  }

  let uuid: string

  if (typeof cryptoApi.randomUUID === "function") {
    uuid = cryptoApi.randomUUID()
  } else {
    const bytes = new Uint8Array(16)
    cryptoApi.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80

    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
    uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }

  return prefix ? `${prefix}-${uuid}` : uuid
}
'@
$secureEntry = Load-SourceFile 'src/lib/secure-id.ts' -AllowMissing
if ($secureEntry.Exists -and !$secureEntry.Text.Contains('export function createSecureId')) {
    throw 'src/lib/secure-id.ts already exists with different content. Inspect it before proceeding.'
}
if (!$secureEntry.Exists) { $secureEntry.Text = $secureId }

# Finance: modern submit event type and secure ID helper.
$finance = 'src/components/finance/finance-module.tsx'
Replace-ExactOnce $finance 'import type { FormEvent } from "react"' 'import type { SubmitEvent } from "react"' 'Finance React submit type'
$financeEntry = Load-SourceFile $finance
$financeEntry.Text = $financeEntry.Text.Replace('FormEvent', 'SubmitEvent')
Add-SecureIdImport $finance
Replace-RegexOnce $finance '(?ms)^function createId\(\)\s*\{.*?^\}' "function createId() {`n  return createSecureId(`"finance`")`n}" 'Finance secure ID generator'

# Task persistence: secure IDs.
$taskPersistence = 'src/components/tasks/persistence.ts'
Add-SecureIdImport $taskPersistence
Replace-RegexOnce $taskPersistence '(?ms)^export function createId\(prefix: string\)\s*\{.*?^\}' "export function createId(prefix: string) {`n  return createSecureId(prefix)`n}" 'Task secure ID generator'

# Workflow persistence: secure IDs.
$workflowPersistence = 'src/components/workflows/persistence.ts'
Add-SecureIdImport $workflowPersistence
Replace-RegexOnce $workflowPersistence '(?ms)^export function createId\(prefix: string\)\s*\{.*?^\}' "export function createId(prefix: string) {`n  return createSecureId(prefix)`n}" 'Workflow secure ID generator'

# Replace deprecated React form event typings.
foreach ($relative in @('src/components/tasks/tasks-module.tsx', 'src/components/workflows/workflows-module.tsx')) {
    Replace-ExactOnce $relative 'import type { FormEvent } from "react"' 'import type { SubmitEvent } from "react"' 'React submit event import'
    $entry = Load-SourceFile $relative
    $entry.Text = $entry.Text.Replace('FormEvent', 'SubmitEvent')
    $entry.Text = $entry.Text.Replace('function submit(event: SubmitEvent)', 'function submit(event: SubmitEvent<HTMLFormElement>)')
}

# Task sorting and customer display.
$tasksModule = 'src/components/tasks/tasks-module.tsx'
Replace-ExactOnce $tasksModule '].sort(),' '].sort((left, right) => left.localeCompare(right)),)' 'Locale-aware assignee sorting'
$customerNamePattern = '(?ms)^  function customerName\(id: string\)\s*\{.*?^  \}'
$customerNameReplacement = @'
  function customerName(id: string) {
    const customer = customers.find((item) => item.id === id)

    if (!customer) return "\u2014"

    return customer.company
      ? `${customer.name} \u00b7 ${customer.company}`
      : customer.name
  }
'@
Replace-RegexOnce $tasksModule $customerNamePattern $customerNameReplacement 'Task customer display simplification'

# Make form label text explicit to prevent ambiguous whitespace diagnostics.
$taskLabels = @(
    @("              Description`n              <textarea", "              <span>Description</span>`n              <textarea", 'Task description label'),
    @("                Priority`n                <select", "                <span>Priority</span>`n                <select", 'Task priority label'),
    @("                Status`n                <select", "                <span>Status</span>`n                <select", 'Task status label'),
    @("              Linked customer`n              <select", "              <span>Linked customer</span>`n              <select", 'Task customer label')
)
foreach ($patch in $taskLabels) { Replace-ExactOnce $tasksModule $patch[0] $patch[1] $patch[2] }

# Workflow engine: reject object coercion and validate numeric comparisons.
$engineReplacement = @'
import type { Action, Condition, Workflow, WorkflowEvent } from "./types"

const processedEvents = new Set<string>()

function comparableString(value: unknown): string | null {
  if (typeof value === "string") return value.toLowerCase()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value === "boolean") return value ? "true" : "false"
  return null
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value !== "string" || value.trim() === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function matchesCondition(condition: Condition, event: WorkflowEvent): boolean {
  const value = event.data[condition.field]
  if (value === undefined || value === null) return false

  if (condition.operator === "greaterThan" || condition.operator === "lessThan") {
    const actual = finiteNumber(value)
    const expected = finiteNumber(condition.value)
    if (actual === null || expected === null) return false
    return condition.operator === "greaterThan" ? actual > expected : actual < expected
  }

  const actual = comparableString(value)
  if (actual === null) return false
  const expected = condition.value.toLowerCase()

  switch (condition.operator) {
    case "is": return actual === expected
    case "isNot": return actual !== expected
    case "contains": return actual.includes(expected)
    default: return false
  }
}

export function matchesWorkflow(workflow: Workflow, event: WorkflowEvent): boolean {
  if (!workflow.enabled || workflow.trigger !== event.trigger) return false
  if (workflow.conditions.length === 0) return true
  const results = workflow.conditions.map((condition) => matchesCondition(condition, event))
  return workflow.conditionLogic === "AND" ? results.every(Boolean) : results.some(Boolean)
}

export function executeActions(workflow: Workflow, event: WorkflowEvent) {
  const eventKey = `${workflow.id}:${event.key}`
  if (processedEvents.has(eventKey)) return { skipped: true, actions: [] as Action[] }
  processedEvents.add(eventKey)
  return { skipped: false, actions: workflow.actions }
}

export function resetProcessedEvents() {
  processedEvents.clear()
}
'@
$engine = Load-SourceFile 'src/components/workflows/engine.ts'
$engine.Text = $engineReplacement.TrimEnd()

# Workflow runtime: split action handlers, validate identifiers, and preserve corrupt data.
$runtimeReplacement = @'
import { executeActions, matchesWorkflow } from "./engine"
import { createId, loadExecutions, loadWorkflows, saveExecutions } from "./persistence"
import type { Action, Workflow, WorkflowEvent, WorkflowExecution } from "./types"

export const WORKFLOW_EVENT = "nexora:workflow-event"

const TASKS_KEY = "nexora.tasks.v1"
const NOTIFICATIONS_KEY = "nexora.notifications.v1"

type StoredRecord = Record<string, unknown>

function readStoredArray(key: string): unknown[] {
  const raw = window.localStorage.getItem(key)
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error(`Stored value for ${key} is not an array.`)
  return parsed
}

function writeStoredArray(key: string, value: unknown[]): void {
  window.localStorage.setItem(key, JSON.stringify(value))
}

function createTask(workflow: Workflow, action: Extract<Action, { type: "Create task" }>): void {
  const now = new Date().toISOString()
  const tasks = readStoredArray(TASKS_KEY)
  tasks.push({
    id: createId("task"),
    title: action.title,
    description: "Created by workflow",
    priority: action.priority,
    status: "To Do",
    assignee: action.assignee,
    dueDate: "",
    customerId: "",
    createdAt: now,
    updatedAt: now,
    activity: [{
      id: createId("activity"),
      type: "Created",
      detail: `Created by ${workflow.name}`,
      createdAt: now,
    }],
  })
  writeStoredArray(TASKS_KEY, tasks)
}

function updateTaskStatus(
  action: Extract<Action, { type: "Update task status" }>,
  event: WorkflowEvent,
): void {
  const taskId = event.data.taskId
  if (typeof taskId !== "string" || taskId.trim() === "") {
    throw new Error("Workflow event does not contain a valid task ID.")
  }

  const tasks = readStoredArray(TASKS_KEY)
  const updated = tasks.map((task) => {
    if (!task || typeof task !== "object" || Array.isArray(task)) return task
    const item = task as StoredRecord
    return item.id === taskId
      ? { ...item, status: action.status, updatedAt: new Date().toISOString() }
      : item
  })
  writeStoredArray(TASKS_KEY, updated)
}

function createNotification(action: Extract<Action, { type: "Create in-app notification" }>): void {
  const notifications = readStoredArray(NOTIFICATIONS_KEY)
  notifications.unshift({
    id: createId("notification"),
    title: action.title,
    message: action.message,
    createdAt: new Date().toISOString(),
    read: false,
  })
  writeStoredArray(NOTIFICATIONS_KEY, notifications)
}

function applyAction(workflow: Workflow, action: Action, event: WorkflowEvent): void {
  switch (action.type) {
    case "Create task":
      createTask(workflow, action)
      return
    case "Update task status":
      updateTaskStatus(action, event)
      return
    case "Create in-app notification":
      createNotification(action)
      return
    case "Record workflow execution":
      return
  }
}

function applyActions(workflow: Workflow, event: WorkflowEvent): void {
  for (const action of workflow.actions) applyAction(workflow, action, event)
}

function recordExecution(
  workflow: Workflow,
  status: "Success" | "Failure",
  detail: string,
  eventKey: string,
): void {
  const execution: WorkflowExecution = {
    id: createId("execution"),
    workflowId: workflow.id,
    workflowName: workflow.name,
    status,
    startedAt: new Date().toISOString(),
    detail,
    eventKey,
  }
  saveExecutions([execution, ...loadExecutions()].slice(0, 200))
}

function processMatchingWorkflow(workflow: Workflow, event: WorkflowEvent): void {
  if (!matchesWorkflow(workflow, event)) return
  const result = executeActions(workflow, event)
  if (result.skipped) return

  try {
    applyActions(workflow, event)
    recordExecution(workflow, "Success", `Executed ${result.actions.length} action(s).`, event.key)
  } catch {
    recordExecution(workflow, "Failure", "One or more actions could not be applied.", event.key)
  }
}

export function processWorkflowEvent(event: WorkflowEvent): void {
  for (const workflow of loadWorkflows()) processMatchingWorkflow(workflow, event)
}

export function dispatchWorkflowEvent(event: WorkflowEvent): void {
  window.dispatchEvent(new CustomEvent<WorkflowEvent>(WORKFLOW_EVENT, { detail: event }))
}
'@
$runtime = Load-SourceFile 'src/components/workflows/runtime.ts'
$runtime.Text = $runtimeReplacement.TrimEnd()

# Workflow editor: modern form types and validate task IDs instead of coercing objects.
$workflowModule = 'src/components/workflows/workflows-module.tsx'
Replace-ExactOnce $workflowModule 'const taskId = String(event.data.taskId ?? "")' "const rawTaskId = event.data.taskId`n            if (typeof rawTaskId !== `"string`" || rawTaskId.trim() === `"`") continue`n            const taskId = rawTaskId" 'Workflow editor task ID validation'
$workflowModuleEntry = Load-SourceFile $workflowModule
$workflowModuleEntry.Text = $workflowModuleEntry.Text.Replace('            if (!taskId) continue', '')

# Give the workflow template's omitted fields a named alias (S4323).
Replace-ExactOnce $workflowModule 'const starterTemplates: Omit<Workflow, "id" | "createdAt" | "updatedAt">[] = [' "type WorkflowTemplateFields = `"id`" | `"createdAt`" | `"updatedAt`"`ntype WorkflowTemplate = Omit<Workflow, WorkflowTemplateFields>`n`nconst starterTemplates: WorkflowTemplate[] = [" 'Workflow template field alias'

# Replace the nested action-type ternary with a switch.
$oldActionBlock = @'
                        const type = event.target.value
                        const next: Action =
                          type === "Create task"
                            ? {
                                id: action.id,
                                type,
                                title: "Follow-up task",
                                assignee: "",
                                priority: "Medium",
                              }
                            : type === "Update task status"
                              ? { id: action.id, type, status: "In Progress" }
                              : type === "Create in-app notification"
                                ? {
                                    id: action.id,
                                    type,
                                    title: "Workflow notification",
                                    message: "",
                                  }
                                : { id: action.id, type: "Record workflow execution" }
'@
$newActionBlock = @'
                        const type = event.target.value
                        let next: Action
                        switch (type) {
                          case "Create task":
                            next = {
                              id: action.id,
                              type: "Create task",
                              title: "Follow-up task",
                              assignee: "",
                              priority: "Medium",
                            }
                            break
                          case "Update task status":
                            next = { id: action.id, type: "Update task status", status: "In Progress" }
                            break
                          case "Create in-app notification":
                            next = {
                              id: action.id,
                              type: "Create in-app notification",
                              title: "Workflow notification",
                              message: "",
                            }
                            break
                          default:
                            next = { id: action.id, type: "Record workflow execution" }
                        }
'@
Replace-ExactOnce $workflowModule $oldActionBlock $newActionBlock 'Workflow action switch refactor'

# Explicit label spans for workflow controls flagged by JSX whitespace diagnostics.
foreach ($patch in @(
    @("                Trigger`n                <select", "                <span>Trigger</span>`n                <select", 'Workflow trigger label'),
    @("              Description`n              <textarea", "              <span>Description</span>`n              <textarea", 'Workflow description label')
)) { Replace-ExactOnce $workflowModule $patch[0] $patch[1] $patch[2] }

# Dashboard: path normalization, intentional promise discard, readonly props.
$dashboard = 'src/Dashboard.tsx'
$dashboardPathHelper = @'
function normalizePathname(pathname: string): string {
  let end = pathname.length
  while (end > 1 && pathname.charCodeAt(end - 1) === 47) end -= 1
  return pathname.slice(0, end)
}

function getModulePath(label: string) {
'@
Replace-ExactOnce $dashboard 'function getModulePath(label: string) {' $dashboardPathHelper 'Dashboard pathname normalization'
Replace-ExactOnce $dashboard 'const pathname = location.pathname.replace(/\/+$/, "") || "/"' 'const pathname = normalizePathname(location.pathname)' 'Dashboard pathname regex removal'
Replace-ExactOnce $dashboard '    routerNavigate(getModulePath(page))' '    void routerNavigate(getModulePath(page))' 'Dashboard navigation promise handling'
Replace-ExactOnce $dashboard 'function Navigation({ onClose }: { onClose?: () => void }) {' 'function Navigation({ onClose }: Readonly<{ onClose?: () => void }>) {' 'Readonly navigation props'
$metricOld = @'
function MetricCard({
  label,
  value,
  change,
  note,
  icon: Icon,
}: {
  label: string
  value: string
  change: string
  note: string
  icon: LucideIcon
}) {
'@
$metricNew = @'
function MetricCard({
  label,
  value,
  change,
  note,
  icon: Icon,
}: Readonly<{
  label: string
  value: string
  change: string
  note: string
  icon: LucideIcon
}>) {
'@
Replace-ExactOnce $dashboard $metricOld $metricNew 'Readonly metric card props'

# Safe Tailwind canonical class replacements. Only exact utility spellings change.
$tailwindFiles = @('src/components/finance/finance-module.tsx', 'src/Dashboard.tsx')
$tailwindMap = [ordered]@{
  'min-w-[850px]' = 'min-w-212.5'
  'min-w-[600px]' = 'min-w-150'
  'sm:max-w-[540px]' = 'sm:max-w-135'
  'sm:max-w-[480px]' = 'sm:max-w-120'
  'sm:max-w-[420px]' = 'sm:max-w-105'
  'h-[76px]' = 'h-19'
  'w-[264px]' = 'w-66'
  'lg:pl-[264px]' = 'lg:pl-66'
  'w-[190px]' = 'w-47.5'
  'xl:w-[230px]' = 'xl:w-57.5'
  'h-[190px]' = 'h-47.5'
  'max-w-[42px]' = 'max-w-10.5'
  'sm:w-[230px]' = 'sm:w-57.5'
  'min-w-[640px]' = 'min-w-160'
}
foreach ($relative in $tailwindFiles) {
    $entry = Load-SourceFile $relative
    foreach ($oldClass in $tailwindMap.Keys) {
        $entry.Text = $entry.Text.Replace($oldClass, $tailwindMap[$oldClass])
    }
}

# GitHub Actions YAML: create a workflow if blank, otherwise quote only the top-level on key.
$yamlPath = '.github/workflows/quality.yml'
$yamlEntry = Load-SourceFile $yamlPath -AllowMissing
$workflowYaml = @'
name: Nexora Quality

"on":
  push:
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: quality-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  quality:
    name: Code quality and tests
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - name: Checkout repository
        uses: actions/checkout@v7
        with:
          persist-credentials: false
      - name: Setup Node.js
        uses: actions/setup-node@v7
        with:
          node-version: "26"
          cache: npm
      - name: Install dependencies
        run: npm ci
      - name: Install Chromium
        run: npx playwright install --with-deps chromium
      - name: Run complete quality pipeline
        run: npm run check:all
'@
if ([string]::IsNullOrWhiteSpace($yamlEntry.Text)) {
    $yamlEntry.Text = $workflowYaml.TrimEnd()
} elseif ($yamlEntry.Text -match '(?m)^on:\s*$') {
    $yamlEntry.Text = [regex]::Replace($yamlEntry.Text, '(?m)^on:(\s*)$', '"on":$1', 1)
} elseif ($yamlEntry.Text -notmatch '(?m)^"on":\s*$') {
    throw 'Existing quality.yml has no top-level on key and is not empty. Inspect it manually; no files have been written.'
}

# Ensure there are no remaining insecure Math.random fallbacks in the three ID helpers.
foreach ($relative in @($finance, $taskPersistence, $workflowPersistence)) {
    $entry = Load-SourceFile $relative
    if ($entry.Text -match 'Math\.random\(\)') {
        throw "Math.random() remains in $relative after preparing secure ID patch. No files have been written."
    }
}

# All patch assertions passed. Back up every existing target before writing any changes.
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $root (Join-Path '_backups' "terminal-sonar-repair-$timestamp")
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
foreach ($relative in $state.Keys) {
    $entry = $state[$relative]
    if ($entry.Exists) {
        $backupPath = Join-Path $backupRoot $relative
        $backupDir = Split-Path -Parent $backupPath
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        Copy-Item -LiteralPath $entry.Path -Destination $backupPath -Force
    }
}

foreach ($relative in $state.Keys) {
    $entry = $state[$relative]
    $directory = Split-Path -Parent $entry.Path
    if (!(Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
    $content = $entry.Text.Replace("`n", $entry.NewLine)
    [System.IO.File]::WriteAllText($entry.Path, $content, $utf8NoBom)
}

Write-Host "`nSource patches applied. Backup: $backupRoot" -ForegroundColor Green

# Format only files touched by this repair; do not run Prettier across the entire repository.
$formatTargets = @(
  'src/lib/secure-id.ts',
  'src/components/finance/finance-module.tsx',
  'src/components/tasks/persistence.ts',
  'src/components/tasks/tasks-module.tsx',
  'src/components/workflows/engine.ts',
  'src/components/workflows/persistence.ts',
  'src/components/workflows/runtime.ts',
  'src/components/workflows/workflows-module.tsx',
  'src/Dashboard.tsx',
  '.github/workflows/quality.yml'
)
npx prettier --write $formatTargets
if ($LASTEXITCODE -ne 0) { throw "Prettier failed. Review changes and backup at $backupRoot." }

$checks = @(
  'npm run format:check',
  'npm run lint',
  'npm run typecheck',
  'npm run test',
  'npm run test:e2e',
  'npm run build'
)
foreach ($check in $checks) {
    Write-Host "`n========== $check ==========" -ForegroundColor Cyan
    cmd.exe /d /c $check
    if ($LASTEXITCODE -ne 0) {
        throw "Validation failed: $check. No commit was created. Backup: $backupRoot"
    }
}

git diff --check
if ($LASTEXITCODE -ne 0) { throw "git diff --check failed. Backup: $backupRoot" }

Write-Host "`n========== REPAIR SUMMARY ==========" -ForegroundColor Green
Write-Host 'All configured local checks passed. No commit or push was performed.' -ForegroundColor Green
Write-Host "Backup: $backupRoot"
Write-Host "`nGit status:"
git status --short --branch
Write-Host "`nDiff summary:"
git --no-pager diff --stat
Write-Host "`nExisting untracked Documents work was not staged, deleted, or modified by this script."
