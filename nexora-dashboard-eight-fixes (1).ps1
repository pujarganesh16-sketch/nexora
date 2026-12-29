$ErrorActionPreference = "Stop"
Set-Location "C:\Users\pujar\business-operations-platform"

$dashboard = "src\Dashboard.tsx"
$settings = ".vscode\settings.json"
$workflow = ".github\workflows\quality.yml"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = "_backups\nexora-eight-fixes-$timestamp"
$stage = "nexora-repair-staging-$timestamp"

foreach ($file in @($dashboard, $settings, $workflow)) {
    if (!(Test-Path -LiteralPath $file)) {
        throw "Required file not found: $file"
    }
}

# Remove only the known staging directory left by the previous failed attempt,
# and only when it contains exactly the three files created by that attempt.
$oldStage = "nexora-repair-staging-20261225-224018"
if (Test-Path -LiteralPath $oldStage) {
    $oldNames = @(Get-ChildItem -LiteralPath $oldStage -Force | ForEach-Object { $_.Name } | Sort-Object)
    $expectedNames = @("Dashboard.tsx", "quality.yml", "settings.json") | Sort-Object
    if (($oldNames -join "|") -eq ($expectedNames -join "|")) {
        Remove-Item -LiteralPath $oldStage -Recurse -Force
        Write-Host "Removed the exact staging folder left by the previous failed repair." -ForegroundColor Yellow
    } else {
        Write-Warning "Left $oldStage untouched because its contents differ from the expected repair staging files."
    }
}

# Back up all target files.
foreach ($file in @($dashboard, $settings, $workflow)) {
    $destination = Join-Path $backup $file
    New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
    Copy-Item -LiteralPath $file -Destination $destination -Force
}
Write-Host "Backup created: $backup" -ForegroundColor Green

$nodeScript = @'
const fs = require("fs");
const path = require("path");

const root = process.cwd();
const dashboardPath = path.join(root, "src", "Dashboard.tsx");
const settingsPath = path.join(root, ".vscode", "settings.json");
const workflowPath = path.join(root, ".github", "workflows", "quality.yml");
const stagePath = path.join(root, process.env.NEXORA_STAGE);

let source = fs.readFileSync(dashboardPath, "utf8").replace(/\r\n/g, "\n");
let workflow = fs.readFileSync(workflowPath, "utf8").replace(/\r\n/g, "\n");
const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));

function unique(text, marker, description) {
  const first = text.indexOf(marker);
  if (first < 0 || text.indexOf(marker, first + marker.length) >= 0) {
    throw new Error(`Expected exactly one ${description}.`);
  }
  return first;
}

// 1. Find the exact six dashboard conditions and the distinctive roadmap branch.
console.log("[1/5] Extracting Dashboard page branches.");

const pageMarkers = [
  '          {activePage === "Documents" ? (',
  '          ) : activePage === "Invoices" ? (',
  '          ) : activePage === "Customers" ? (',
  '          ) : activePage === "Tasks" ? (',
  '          ) : activePage === "Workflows" ? (',
  '          ) : activePage === "Overview" ? ('
];
const labels = ["Documents", "Invoices", "Customers", "Tasks", "Workflows", "Overview"];
const roadmapMarker = '          ) : (\n            <div className="mx-auto flex min-h-[70vh]';
const closeMarker = "\n          )}\n        </main>";

if (source.includes("function renderDashboardPage()") || source.includes("{renderDashboardPage()}")) {
  throw new Error("A previous Dashboard renderer appears to exist. No changes written.");
}

const positions = [];
let cursor = unique(source, pageMarkers[0], "Documents page branch");
positions.push(cursor);
cursor += pageMarkers[0].length;

for (let i = 1; i < pageMarkers.length; i++) {
  const p = source.indexOf(pageMarkers[i], cursor);
  if (p < 0) throw new Error(`Could not locate the ${labels[i]} page branch in order.`);
  positions.push(p);
  cursor = p + pageMarkers[i].length;
}

const roadmapPosition = unique(source, roadmapMarker, "distinctive roadmap branch");
if (roadmapPosition <= positions[5]) {
  throw new Error("Roadmap marker appears before the Overview branch.");
}

const closePosition = source.lastIndexOf(closeMarker);
if (closePosition < roadmapPosition || source.indexOf(closeMarker) !== closePosition) {
  throw new Error("Could not uniquely locate the final page-selector closing boundary.");
}

const branches = labels.map((label, i) => {
  const start = positions[i] + pageMarkers[i].length;
  const end = i === labels.length - 1 ? roadmapPosition : positions[i + 1];
  const body = source.slice(start, end).trim();
  if (!body) throw new Error(`The ${label} page branch is empty.`);
  return { label, body };
});

const roadmapNodeOffset = roadmapMarker.indexOf("<div");
const fallback = source.slice(roadmapPosition + roadmapNodeOffset, closePosition).trim();
if (!fallback.startsWith('<div className="mx-auto flex min-h-[70vh]')) {
  throw new Error("Roadmap branch extraction did not start at its known root element.");
}

const rendererLines = [
  "function renderDashboardPage(",
  "  activePage: string,",
  "  CurrentIcon: LucideIcon,",
  "  currentModule: NavigationItem | undefined,",
  "  navigate: (page: string) => void,",
  "  filteredActivity: typeof activityItems,",
  ") {",
  "  switch (activePage) {"
];
for (const branch of branches) {
  rendererLines.push(
    `    case ${JSON.stringify(branch.label)}:`,
    "      return (",
    branch.body,
    "      )"
  );
}
rendererLines.push(
  "    default:",
  "      return (",
  fallback,
  "      )",
  "  }",
  "}",
  ""
);
const renderer = rendererLines.join("\n") + "\n";

const selectorEnd = closePosition + "\n          )}".length;
if (!source.slice(selectorEnd).startsWith("\n        </main>")) {
  throw new Error("Selector end did not align with the actual main element.");
}
source = source.slice(0, positions[0]) +
  "          {renderDashboardPage(activePage, CurrentIcon, currentModule, navigate, filteredActivity)}" +
  source.slice(selectorEnd);
console.log("All six modules and the roadmap fallback preserved in a switch.");

// 2. Extract the existing overdue-task effect without changing its event payload.
console.log("[2/5] Extracting overdue-task evaluation.");
const overdueMarker = '  useEffect(() => {\n    try {\n      const parsed: unknown = JSON.parse(window.localStorage.getItem("nexora.tasks.v1") ?? "[]")';
const overdueStart = unique(source, overdueMarker, "overdue-task effect");
const effectEndMarker = "\n  }, [])";
const overdueEnd = source.indexOf(effectEndMarker, overdueStart);
if (overdueEnd < 0) throw new Error("Could not locate the overdue-task effect end.");
const oldOverdue = source.slice(overdueStart, overdueEnd);
for (const required of ["for (const task of parsed)", "dispatchWorkflowEvent", "Task overdue"]) {
  if (!oldOverdue.includes(required)) throw new Error(`Original overdue logic missing ${required}.`);
}
source = source.slice(0, overdueStart) +
  "  useEffect(() => {\n    evaluateOverdueTasks()\n  }, [])" +
  source.slice(overdueEnd + effectEndMarker.length);

// 3. Extract activity filtering.
console.log("[3/5] Extracting activity filtering.");
const filterStart = unique(source, "  const filteredActivity = useMemo(() => {", "activity-filter memo");
const filterEndMarker = "\n  }, [searchQuery])";
const filterEnd = source.indexOf(filterEndMarker, filterStart);
if (filterEnd < 0) throw new Error("Could not locate the activity-filter memo end.");
const oldFilter = source.slice(filterStart, filterEnd);
if (!oldFilter.includes("searchQuery.trim().toLowerCase()") || !oldFilter.includes("activityItems.filter")) {
  throw new Error("Original activity filter did not match expected source.");
}
source = source.slice(0, filterStart) +
  "  const filteredActivity = useMemo(\n    () => filterActivity(searchQuery),\n    [searchQuery],\n  )" +
  source.slice(filterEnd + filterEndMarker.length);

const helpers = `function dispatchOverdueTask(task: unknown): void {
  if (!task || typeof task !== "object") return

  const item = task as Record<string, unknown>

  if (
    typeof item.id !== "string" ||
    typeof item.dueDate !== "string" ||
    !item.dueDate ||
    item.status === "Completed"
  ) return

  const overdueAt = new Date(\`\${item.dueDate}T23:59:59\`).getTime()
  if (!(overdueAt < Date.now())) return

  dispatchWorkflowEvent({
    key: \`overdue:\${item.id}\`,
    trigger: "Task overdue",
    data: {
      taskId: item.id,
      taskPriority: item.priority,
      taskStatus: item.status,
      taskAssignee: item.assignee,
      customerAssociation: item.customerId ? "Associated" : "Unassociated",
    },
  })
}

function evaluateOverdueTasks(): void {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem("nexora.tasks.v1") ?? "[]",
    )
    if (Array.isArray(parsed)) parsed.forEach(dispatchOverdueTask)
  } catch {
    // Invalid task data is ignored for workflow overdue evaluation.
  }
}

function filterActivity(query: string) {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return activityItems

  return activityItems.filter((item) =>
    \`\${item.name} \${item.detail} \${item.status}\`
      .toLowerCase()
      .includes(normalizedQuery),
  )
}

`;

const appPosition = unique(source, "function App() {", "App declaration for helper insertion");
source = source.slice(0, appPosition) + helpers + renderer + source.slice(appPosition);

// 4. Fix footer spacing and mojibake. Use match(), not matchAll(), so no /g
// requirement can cause the previous runtime exception.
console.log("[4/5] Fixing footer spacing.");
const footerPattern = /^([ \t]*)(Demonstration environment (?:\u00c2)?\u00b7 Not connected to live services)$/m;
const footerMatch = source.match(footerPattern);
if (!footerMatch) throw new Error("Could not identify the original footer text.");
source = source.replace(
  footerPattern,
  (_, indentation, text) => `${indentation}<span>${text.replace(/\u00c2\u00b7/g, "\u00b7")}</span>`
);
source = source.replace(/\u00c2\u00a9/g, "\u00a9").replace(/\u00c2\u00b7/g, "\u00b7");

// 5. Keep the quoted 'on' key for YAML 1.1 parser compatibility while
// making event mappings explicit. Configure the VS Code YAML language service.
console.log("[5/5] Configuring YAML 1.2 and GitHub Actions schema.");
const oldHeader = 'name: Quality\n\n"on":\n  push:\n  pull_request:\n  workflow_dispatch:';
if (!workflow.startsWith(oldHeader)) {
  throw new Error("The GitHub Actions header differs from the inspected source.");
}
workflow = workflow.replace(
  oldHeader,
  'name: Quality\n\n"on":\n  push: {}\n  pull_request: {}\n  workflow_dispatch: {}'
);
settings["yaml.yamlVersion"] = "1.2";
settings["yaml.validate"] = true;
settings["yaml.schemaStore.enable"] = true;
const schemas = settings["yaml.schemas"] ?? {};
if (typeof schemas !== "object" || schemas === null || Array.isArray(schemas)) {
  throw new Error("Existing yaml.schemas setting is not an object.");
}
schemas["https://json.schemastore.org/github-workflow.json"] = [".github/workflows/*.yml"];
settings["yaml.schemas"] = schemas;

// Confirm that all transformations are represented before writing staging files.
for (const required of [
  "function renderDashboardPage(",
  "{renderDashboardPage(activePage, CurrentIcon, currentModule, navigate, filteredActivity)}",
  "function dispatchOverdueTask(task: unknown)",
  "function evaluateOverdueTasks(): void",
  "function filterActivity(query: string)",
  "<span>Demonstration environment"
]) {
  if (!source.includes(required)) throw new Error(`Staged source missing ${required}.`);
}
if (source.includes('{activePage === "Documents" ? (')) {
  throw new Error("The original nested page selector remains.");
}

fs.mkdirSync(stagePath, { recursive: true });
fs.writeFileSync(path.join(stagePath, "Dashboard.tsx"), source, "utf8");
fs.writeFileSync(path.join(stagePath, "settings.json"), JSON.stringify(settings, null, 2) + "\n", "utf8");
fs.writeFileSync(path.join(stagePath, "quality.yml"), workflow, "utf8");
console.log("Generated three staged files; originals remain untouched until Prettier succeeds.");
'@

$tempScript = Join-Path $env:TEMP "nexora-eight-fixes-$timestamp.cjs"
$env:NEXORA_STAGE = $stage
[System.IO.File]::WriteAllText($tempScript, $nodeScript, (New-Object System.Text.UTF8Encoding($false)))

try {
    Write-Host "`nGenerating staged source changes..." -ForegroundColor Cyan
    & node.exe $tempScript
    if ($LASTEXITCODE -ne 0) { throw "Source transformation failed. Original files remain unchanged." }

    Write-Host "`nParsing and formatting staged files..." -ForegroundColor Cyan
    & npx.cmd prettier --write "$stage\Dashboard.tsx" "$stage\settings.json" "$stage\quality.yml"
    if ($LASTEXITCODE -ne 0) { throw "Staged validation failed. Original files remain unchanged." }

    # Copy only after all three staged files parse and format successfully.
    Copy-Item "$stage\Dashboard.tsx" $dashboard -Force
    Copy-Item "$stage\settings.json" $settings -Force
    Copy-Item "$stage\quality.yml" $workflow -Force
}
finally {
    Remove-Item $tempScript -Force -ErrorAction SilentlyContinue
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item Env:\NEXORA_STAGE -ErrorAction SilentlyContinue
}

Write-Host "`nChecking whitespace..." -ForegroundColor Cyan
& git.exe diff --check
if ($LASTEXITCODE -ne 0) { throw "Whitespace validation failed. Backup: $backup" }

Write-Host "`nRunning complete quality pipeline..." -ForegroundColor Cyan
& npm.cmd run check:all
$pipelineExit = $LASTEXITCODE

if ($pipelineExit -ne 0) {
    Write-Warning "Quality pipeline failed. The modified files are retained for diagnosis; originals are in $backup."
    throw "Project quality pipeline failed with exit code $pipelineExit."
}

Write-Host "`n========== REPAIR SUMMARY ==========" -ForegroundColor Green
Write-Host "Backup: $backup"
Write-Host "Dashboard page selection: switch renderer created inside App"
Write-Host "Overdue-task and activity filtering logic: extracted"
Write-Host "Footer spacing: corrected"
Write-Host "YAML schema and language version: configured"
Write-Host "Full project quality pipeline: passed"
Write-Host "No Git commit was created."
Write-Host "`n========== GIT STATUS ==========" -ForegroundColor Cyan
git status --short --branch
