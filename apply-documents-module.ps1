$ErrorActionPreference = "Stop"
Set-Location "C:\Users\pujar\business-operations-platform"

Write-Host "`n========== NEXORA DOCUMENTS MODULE ==========" -ForegroundColor Cyan

$expectedBranch = "feat/workflow-automation"
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw "Unable to read Git branch." }
if ($branch -ne $expectedBranch) { throw "Expected branch '$expectedBranch', found '$branch'. No files changed." }

$head = (git rev-parse --short HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw "Unable to read Git HEAD." }
if ($head -ne "aa7225a") { throw "Expected workflow checkpoint aa7225a, found '$head'. No files changed." }

$status = @(git status --porcelain=v1)
if ($LASTEXITCODE -ne 0) { throw "Unable to read Git status." }
if ($status.Count -gt 0) {
    $status
    throw "Working tree is not clean. Preserve and inspect existing work before applying the Documents module."
}

$dashboardPath = (Resolve-Path ".\src\Dashboard.tsx").Path
$importAnchor = 'import { WorkflowsModule } from "@/components/workflows/workflows-module"'
$branchAnchor = @'
          ) : activePage === "Workflows" ? (
            <WorkflowsModule />
          ) : activePage === "Overview" ? (
'@

$dashboard = [IO.File]::ReadAllText($dashboardPath).Replace("`r`n", "`n")
if ($dashboard.Contains('import { DocumentsModule } from "@/components/documents/documents-module"')) {
    throw "DocumentsModule import already exists. Stop to avoid duplicate integration."
}
if ([regex]::Matches($dashboard, [regex]::Escape($importAnchor)).Count -ne 1) {
    throw "Expected one WorkflowsModule import anchor. No files changed."
}
$branchAnchor = $branchAnchor.Replace("`r`n", "`n")
if ([regex]::Matches($dashboard, [regex]::Escape($branchAnchor)).Count -ne 1) {
    throw "Expected one Workflows route branch anchor. No files changed."
}

$archiveRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceRoot = Join-Path $archiveRoot "src\components\documents"
$testSource = Join-Path $archiveRoot "tests\e2e\documents.spec.ts"
if (!(Test-Path $sourceRoot) -or !(Test-Path $testSource)) {
    throw "The extracted source files are incomplete. Re-extract the full ZIP and retry."
}

$destination = ".\src\components\documents"
if (Test-Path $destination) { throw "Documents directory already exists. Stop to avoid overwriting files." }
if (Test-Path ".\tests\e2e\documents.spec.ts") { throw "Documents E2E test already exists. Stop to avoid overwriting files." }
New-Item -ItemType Directory -Path $destination -Force | Out-Null
Copy-Item (Join-Path $sourceRoot "*") $destination -Recurse -Force
Copy-Item $testSource ".\tests\e2e\documents.spec.ts"

$dashboard = $dashboard.Replace(
    $importAnchor,
    $importAnchor + "`nimport { DocumentsModule } from `"@/components/documents/documents-module`""
)
$newBranch = @'
          ) : activePage === "Workflows" ? (
            <WorkflowsModule />
          ) : activePage === "Documents" ? (
            <DocumentsModule />
          ) : activePage === "Overview" ? (
'@
$newBranch = $newBranch.Replace("`r`n", "`n")
$dashboard = $dashboard.Replace($branchAnchor, $newBranch)
[IO.File]::WriteAllText($dashboardPath, $dashboard, [System.Text.UTF8Encoding]::new($false))

try {
    Write-Host "`nFormatting new files and dashboard integration..." -ForegroundColor Cyan
    npx prettier --write src/components/documents src/Dashboard.tsx tests/e2e/documents.spec.ts
    if ($LASTEXITCODE -ne 0) { throw "Prettier failed." }

    # Stop only a Vite process whose command line points to this exact project.
    $projectPath = (Get-Location).Path
    $projectVite = @(Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq "node.exe" -and
        $_.CommandLine -match "vite" -and
        $_.CommandLine -like "*$projectPath*"
    })
    foreach ($process in $projectVite) {
        Write-Host "Stopping this project's Vite development server (PID $($process.ProcessId)) for isolated Playwright startup..." -ForegroundColor Yellow
        Stop-Process -Id $process.ProcessId -Force
    }
    if ($projectVite.Count -gt 0) { Start-Sleep -Seconds 2 }

    Write-Host "`nRunning complete quality pipeline..." -ForegroundColor Cyan
    npm run check:all
    if ($LASTEXITCODE -ne 0) { throw "Quality pipeline failed. Changes remain uncommitted for review." }

    git diff --check
    if ($LASTEXITCODE -ne 0) { throw "Git diff check failed. Changes remain uncommitted." }

    git add -- src/Dashboard.tsx src/components/documents tests/e2e/documents.spec.ts
    if ($LASTEXITCODE -ne 0) { throw "Git staging failed." }

    git diff --cached --check
    if ($LASTEXITCODE -ne 0) { throw "Staged diff check failed." }

    git commit -m "feat: build document management module"
    if ($LASTEXITCODE -ne 0) { throw "Commit failed. Review the staged changes." }

    Write-Host "`n========== DOCUMENTS MODULE COMPLETE ==========" -ForegroundColor Green
    git --no-pager log -4 --oneline
    Write-Host "`nFinal Git status:" -ForegroundColor Cyan
    git status --short --branch
}
catch {
    Write-Host "`nDOCUMENTS MODULE STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "No automatic rollback was performed. Existing and new work has been preserved." -ForegroundColor Yellow
    throw
}
