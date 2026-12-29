$ErrorActionPreference = "Stop"
Set-Location "C:\Users\pujar\business-operations-platform"

$dashboard = "src\Dashboard.tsx"
if (!(Test-Path -LiteralPath $dashboard)) { throw "Dashboard file not found: $dashboard" }

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = "_backups\renderer-scope-fix-$timestamp"
$destination = Join-Path $backup $dashboard
New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
Copy-Item -LiteralPath $dashboard -Destination $destination -Force

$encoding = New-Object System.Text.UTF8Encoding($false)
$fullPath = Join-Path (Get-Location).Path $dashboard
$source = [System.IO.File]::ReadAllText($fullPath, [System.Text.Encoding]::UTF8)

# The page renderer is extracted outside App(). Pass the two state values
# used by the Overview branch instead of relying on App-local closures.
$signaturePattern = '(?s)(function renderDashboardPage\(\s*activePage:\s*string,\s*CurrentIcon:\s*LucideIcon,\s*currentModule:\s*NavigationItem\s*\|\s*undefined,\s*navigate:\s*\(page:\s*string\)\s*=>\s*void,\s*filteredActivity:\s*typeof activityItems,)(\s*\)\s*\{)'
$signatureMatches = [regex]::Matches($source, $signaturePattern)
if ($signatureMatches.Count -ne 1) {
    throw "Expected exactly one extracted renderer signature; found $($signatureMatches.Count). No source changes made."
}
$source = [regex]::Replace(
    $source,
    $signaturePattern,
    '$1' + "`n  searchQuery: string,`n  setSearchQuery: (value: string) => void," + '$2',
    1
)

$callPattern = 'renderDashboardPage\(\s*activePage,\s*CurrentIcon,\s*currentModule,\s*navigate,\s*filteredActivity\s*\)'
$callMatches = [regex]::Matches($source, $callPattern)
if ($callMatches.Count -ne 1) {
    throw "Expected exactly one renderDashboardPage call; found $($callMatches.Count). No source changes made."
}
$source = [regex]::Replace(
    $source,
    $callPattern,
    'renderDashboardPage(activePage, CurrentIcon, currentModule, navigate, filteredActivity, searchQuery, setSearchQuery)',
    1
)

[System.IO.File]::WriteAllText($fullPath, $source, $encoding)
Write-Host "Renderer now receives searchQuery and setSearchQuery." -ForegroundColor Green
Write-Host "Backup: $backup"

Write-Host "`nFormatting Dashboard..." -ForegroundColor Cyan
& npx.cmd prettier --write $dashboard
if ($LASTEXITCODE -ne 0) { throw "Prettier failed. Backup: $backup" }

Write-Host "`nRunning TypeScript validation..." -ForegroundColor Cyan
& npm.cmd run typecheck
if ($LASTEXITCODE -ne 0) {
    throw "TypeScript validation failed. Share the diagnostics; backup: $backup"
}

Write-Host "`nRunning complete quality pipeline..." -ForegroundColor Cyan
& npm.cmd run check:all
if ($LASTEXITCODE -ne 0) {
    throw "Quality pipeline failed. Share the failing output; backup: $backup"
}

Write-Host "`n========== RESULT ==========" -ForegroundColor Green
Write-Host "Renderer scope fix applied."
Write-Host "TypeScript validation passed."
Write-Host "Complete quality pipeline passed."
Write-Host "Backup: $backup"
Write-Host "No Git commit created."
Write-Host "`nGit status:" -ForegroundColor Cyan
& git.exe status --short --branch
