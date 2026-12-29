$ErrorActionPreference = 'Stop'

$ProjectRoot = 'C:\Users\pujar\business-operations-platform'
Set-Location -LiteralPath $ProjectRoot

Write-Host "`n========== NEXORA REPAIR RECOVERY ==========" -ForegroundColor Cyan

# Verify that we are repairing the expected working branch.
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not read the current Git branch.' }
if ($branch -ne 'feat/workflow-automation') {
    throw "Expected branch 'feat/workflow-automation' but found '$branch'. No files changed."
}

$taskFile = Join-Path $ProjectRoot 'src\components\tasks\tasks-module.tsx'
if (!(Test-Path -LiteralPath $taskFile)) {
    throw "Tasks module not found: $taskFile"
}

# The prior repair script introduced exactly one extra closing parenthesis
# in the assignee useMemo callback. Refuse to guess if the source differs.
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$source = [System.IO.File]::ReadAllText($taskFile)
$badFragment = 'localeCompare(right)),)'
$badCount = ([regex]::Matches($source, [regex]::Escape($badFragment))).Count

if ($badCount -ne 1) {
    throw "Expected exactly one malformed assignee-sort fragment; found $badCount. No files changed. Please share the current error output."
}

$beforePattern = '(?s)const\s+assignees\s*=\s*useMemo\s*\(\s*\(\)\s*=>.*?localeCompare\(right\)\),\s*\[tasks\],\s*\)'
$afterSource = $source.Replace($badFragment, 'localeCompare(right)),')
if (-not [regex]::IsMatch($afterSource, $beforePattern)) {
    throw 'The corrected useMemo block did not validate. No files changed.'
}

# Back up all files that Prettier may touch in this recovery run.
$relativeFiles = @(
    'src\lib\secure-id.ts',
    'src\components\finance\finance-module.tsx',
    'src\components\tasks\persistence.ts',
    'src\components\tasks\tasks-module.tsx',
    'src\components\workflows\engine.ts',
    'src\components\workflows\persistence.ts',
    'src\components\workflows\runtime.ts',
    'src\components\workflows\workflows-module.tsx',
    'src\Dashboard.tsx',
    '.github\workflows\quality.yml'
)

$backupRoot = Join-Path $ProjectRoot ('.\_backups\sonar-repair-recovery-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null

foreach ($relative in $relativeFiles) {
    $path = Join-Path $ProjectRoot $relative
    if (Test-Path -LiteralPath $path) {
        $destination = Join-Path $backupRoot $relative
        $destinationDirectory = Split-Path -Parent $destination
        New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
        Copy-Item -LiteralPath $path -Destination $destination -Force
    }
}

# Apply only the verified syntax correction.
[System.IO.File]::WriteAllText($taskFile, $afterSource, $utf8NoBom)
Write-Host 'Corrected the malformed Tasks useMemo expression.' -ForegroundColor Green
Write-Host "Backup: $backupRoot" -ForegroundColor DarkGray

# Format only the files touched by the previous repair operation.
$formatPaths = @($relativeFiles | Where-Object { Test-Path -LiteralPath (Join-Path $ProjectRoot $_) })
Write-Host "`n========== FORMAT REPAIRED FILES ==========" -ForegroundColor Cyan
& npx prettier --write @formatPaths
if ($LASTEXITCODE -ne 0) {
    throw "Prettier failed. Original pre-recovery files are backed up at $backupRoot"
}

# Run project checks only after syntax formatting succeeds.
Write-Host "`n========== COMPLETE QUALITY PIPELINE ==========" -ForegroundColor Cyan
& npm run check:all
if ($LASTEXITCODE -ne 0) {
    throw "Quality pipeline failed. No commit was created. Backup: $backupRoot"
}

Write-Host "`n========== GIT DIFF VALIDATION ==========" -ForegroundColor Cyan
& git diff --check
if ($LASTEXITCODE -ne 0) {
    throw 'git diff --check failed. No commit was created.'
}

Write-Host "`n========== FINAL STATUS ==========" -ForegroundColor Cyan
git status --short --branch
git --no-pager diff --stat
Write-Host "`nRECOVERY COMPLETE. No files were staged or committed." -ForegroundColor Green
Write-Host "Backup: $backupRoot" -ForegroundColor DarkGray
