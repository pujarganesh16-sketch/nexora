#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$RepositoryRoot = (Get-Location).Path,
    [string]$PackageRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$repo = [System.IO.Path]::GetFullPath($RepositoryRoot)
$source = [System.IO.Path]::GetFullPath($PackageRoot)

if (-not (Test-Path -LiteralPath (Join-Path $repo '.git'))) {
    throw "RepositoryRoot is not a Git working tree: $repo"
}
$gitRoot = (& git -C $repo rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0) { throw 'Could not validate Git repository root.' }
$gitRoot = [System.IO.Path]::GetFullPath($gitRoot.Trim())
if ($gitRoot -ne $repo) { throw "Run installer against the repository root. Detected Git root: $gitRoot" }

$relativeFiles = @(
    'CLAUDE.md',
    'README-CLAUDE-HANDOFF.md',
    'docs/engineering/PROJECT-HANDOFF-2026-12-29.md',
    'docs/engineering/REPOSITORY-STATE-2026-12-29.md',
    'docs/engineering/BACKEND-AND-WORKFLOW-STATUS.md',
    'docs/engineering/PUBLIC-REPOSITORY-SECURITY.md',
    'tools/Export-Nexora-Claude-Context.ps1',
    'tools/Install-Nexora-Claude-Handoff.ps1'
)

$copyPlan = New-Object 'System.Collections.Generic.List[object]'
$conflicts = New-Object 'System.Collections.Generic.List[string]'
foreach ($relative in $relativeFiles) {
    $from = Join-Path $source ($relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    if (-not (Test-Path -LiteralPath $from -PathType Leaf)) {
        throw "Package file missing: $from"
    }
    $to = Join-Path $repo ($relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    if (Test-Path -LiteralPath $to -PathType Leaf) {
        $sourceHash = (Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash
        $targetHash = (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash
        if ($sourceHash -eq $targetHash) {
            $copyPlan.Add([pscustomobject]@{ Source = $from; Destination = $to; Action = 'Already identical' })
        } else {
            $conflicts.Add($relative)
        }
    } else {
        $copyPlan.Add([pscustomobject]@{ Source = $from; Destination = $to; Action = 'Copy' })
    }
}

if ($conflicts.Count -gt 0) {
    Write-Host 'No files were copied because these destination files already exist with different contents:' -ForegroundColor Yellow
    $conflicts | ForEach-Object { Write-Host " - $_" }
    throw 'Resolve the listed file conflicts manually, then rerun the installer.'
}

foreach ($item in $copyPlan) {
    if ($item.Action -eq 'Copy') {
        $destinationDirectory = Split-Path -Parent $item.Destination
        if (-not (Test-Path -LiteralPath $destinationDirectory)) {
            New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
        }
        Copy-Item -LiteralPath $item.Source -Destination $item.Destination
        Write-Host "Added: $($item.Destination)" -ForegroundColor Green
    } else {
        Write-Host "Unchanged: $($item.Destination)" -ForegroundColor DarkGray
    }
}

Write-Host ''
Write-Host 'Nexora Claude handoff files installed. No existing different file was overwritten.' -ForegroundColor Green
Write-Host 'No source application files, Git index, commits, remotes, or hosted resources were changed.' -ForegroundColor Cyan
