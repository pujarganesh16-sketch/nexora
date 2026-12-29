[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectRoot,
    [switch]$Deploy
)

$ErrorActionPreference = 'Stop'
$bundleRoot = $PSScriptRoot
$projectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$packagePath = Join-Path $projectRoot 'package.json'

if (-not (Test-Path -LiteralPath $packagePath -PathType Leaf)) {
    throw "Project package.json was not found at '$projectRoot'."
}

$package = Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
if ($package.name -ne 'business-operations-platform') {
    throw "Unexpected project package name '$($package.name)'. Refusing to install into this directory."
}

$configPath = Join-Path $projectRoot 'supabase\config.jsonc'
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    throw 'supabase/config.jsonc is missing. Refusing to change the project configuration automatically.'
}
$configText = Get-Content -LiteralPath $configPath -Raw
if ($configText -notmatch '"document-cleanup-worker"\s*:\s*\{[\s\S]*?"verify_jwt"\s*:\s*false') {
    throw 'The existing document-cleanup-worker configuration must set verify_jwt=false for the secret-key wrapper.'
}

$files = @(
    @{ Source = 'src\lib\backend\documents.ts'; Target = 'src\lib\backend\documents.ts'; Existing = $true },
    @{ Source = 'src\lib\backend\documents.service.test.ts'; Target = 'src\lib\backend\documents.service.test.ts'; Existing = $true },
    @{ Source = 'supabase\migrations\202612280003_documents_reliable_lifecycle.sql'; Target = 'supabase\migrations\202612280003_documents_reliable_lifecycle.sql'; Existing = $false },
    @{ Source = 'supabase\functions\document-cleanup-worker\index.ts'; Target = 'supabase\functions\document-cleanup-worker\index.ts'; Existing = $true },
    @{ Source = 'supabase\functions\document-cleanup-worker\worker.ts'; Target = 'supabase\functions\document-cleanup-worker\worker.ts'; Existing = $false },
    @{ Source = 'supabase\functions\document-cleanup-worker\worker.test.ts'; Target = 'supabase\functions\document-cleanup-worker\worker.test.ts'; Existing = $false },
    @{ Source = 'supabase\schedules\document-cleanup-worker.sql'; Target = 'supabase\schedules\document-cleanup-worker.sql'; Existing = $false },
    @{ Source = 'supabase\verify_documents_lifecycle.sql'; Target = 'supabase\verify_documents_lifecycle.sql'; Existing = $false }
)

foreach ($file in $files) {
    $sourcePath = Join-Path $bundleRoot $file.Source
    if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
        throw "Bundle file is missing: $($file.Source)"
    }
    $targetPath = Join-Path $projectRoot $file.Target
    if (-not $file.Existing -and (Test-Path -LiteralPath $targetPath)) {
        throw "Refusing to overwrite existing new target '$($file.Target)'. Inspect it before installing."
    }
    if ($file.Existing -and -not (Test-Path -LiteralPath $targetPath -PathType Leaf)) {
        throw "Expected existing source file is missing: '$($file.Target)'. Refusing a blind replacement."
    }
}

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupRoot = Join-Path $projectRoot "_backups\document-lifecycle-before-install-$timestamp"
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null

foreach ($file in $files | Where-Object { $_.Existing }) {
    $targetPath = Join-Path $projectRoot $file.Target
    $backupPath = Join-Path $backupRoot $file.Target
    New-Item -ItemType Directory -Path (Split-Path -Parent $backupPath) -Force | Out-Null
    Copy-Item -LiteralPath $targetPath -Destination $backupPath
}

foreach ($file in $files) {
    $sourcePath = Join-Path $bundleRoot $file.Source
    $targetPath = Join-Path $projectRoot $file.Target
    New-Item -ItemType Directory -Path (Split-Path -Parent $targetPath) -Force | Out-Null
    Copy-Item -LiteralPath $sourcePath -Destination $targetPath -Force
}

Write-Host "Installed Nexora Documents lifecycle files." -ForegroundColor Green
Write-Host "Project: $projectRoot"
Write-Host "Backup:  $backupRoot"
Write-Host "Files:   $($files.Count)"

$results = [System.Collections.Generic.List[object]]::new()
function Invoke-QualityCheck {
    param(
        [string]$Name,
        [string]$Executable,
        [string[]]$Arguments,
        [string]$WorkingDirectory = $projectRoot
    )
    Write-Host "`n========== $Name ==========" -ForegroundColor Cyan
    Push-Location $WorkingDirectory
    try {
        & $Executable @Arguments
        $exitCode = $LASTEXITCODE
    }
    finally {
        Pop-Location
    }
    $results.Add([pscustomobject]@{
        Check = $Name
        ExitCode = $exitCode
        Result = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
    })
    if ($exitCode -ne 0) {
        throw "Validation failed: $Name (exit $exitCode). Files and pre-install backups were preserved."
    }
}

Invoke-QualityCheck 'Complete Vitest unit-test suite' 'npm' @('exec', 'vitest', 'run')
Invoke-QualityCheck 'TypeScript type-check' 'npm' @('run', 'typecheck')
Invoke-QualityCheck 'Oxlint on changed application source/tests' 'npx' @('oxlint', 'src/lib/backend/documents.ts', 'src/lib/backend/documents.service.test.ts')
$workerDirectory = Join-Path $projectRoot 'supabase\functions\document-cleanup-worker'
Invoke-QualityCheck 'Deno Edge Function type-check' 'deno' @('check', '--config', '.\deno.json', '.\index.ts', '.\worker.ts') $workerDirectory
Invoke-QualityCheck 'Deno worker unit tests' 'deno' @('test', '--config', '.\deno.json', '.\worker.test.ts') $workerDirectory
Invoke-QualityCheck 'Deno lint on worker files' 'deno' @('lint', '--config', '.\deno.json', '.\index.ts', '.\worker.ts', '.\worker.test.ts') $workerDirectory
Invoke-QualityCheck 'Production build' 'npm' @('run', 'build')

Write-Host "`n========== INSTALL VALIDATION REPORT ==========" -ForegroundColor Cyan
$results | Format-Table -AutoSize
Write-Host 'Local files installed and all configured local checks passed.' -ForegroundColor Green

if (-not $Deploy) {
    Write-Host 'No hosted SQL was executed and no hosted function was deployed.' -ForegroundColor Yellow
    Write-Host 'To run the guarded deployment as part of this same process, rerun with -Deploy.'
    return
}

$projectRef = 'knglmezxlekrthwutzcr'
$expectedMigration = '202612280003_documents_reliable_lifecycle.sql'
Push-Location $projectRoot
try {
    Write-Host "`n========== HOSTED MIGRATION HISTORY PREFLIGHT ==========" -ForegroundColor Cyan
    $historyOutput = & supabase migration list --remote=$projectRef 2>&1
    $historyExit = $LASTEXITCODE
    $historyText = $historyOutput | Out-String
    if ($historyExit -ne 0) {
        throw "Supabase migration history could not be read:`n$historyText"
    }

    $expectedApplied = @('202612250001', '202612270001', '202612280001', '202612280002')
    $seenApplied = [System.Collections.Generic.HashSet[string]]::new()
    $targetPending = $false
    foreach ($line in $historyOutput) {
        $cells = @(("$line" -split '\|') | ForEach-Object { $_.Trim().Trim([char]96).Trim() })
        if ($cells.Count -lt 2) { continue }
        $localVersion = $cells[0]
        $remoteVersion = $cells[1]
        if ($remoteVersion -match '^\d{14}$' -and $localVersion -notmatch '^\d{14}$') {
            throw "Remote-only migration '$remoteVersion' detected. Resolve migration history before deployment."
        }
        if ($localVersion -match '^\d{14}$' -and $remoteVersion -match '^\d{14}$') {
            if ($localVersion -ne $remoteVersion) {
                throw "Migration history mismatch: local '$localVersion' versus remote '$remoteVersion'."
            }
            if ($expectedApplied -contains $localVersion) {
                [void]$seenApplied.Add($localVersion)
            }
        }
        if ($localVersion -eq '202612280003' -and [string]::IsNullOrWhiteSpace($remoteVersion)) {
            $targetPending = $true
        }
    }
    $missingApplied = @($expectedApplied | Where-Object { -not $seenApplied.Contains($_) })
    if ($missingApplied.Count -gt 0) {
        throw "Expected previously applied migrations are not matched remotely: $($missingApplied -join ', ')"
    }
    if (-not $targetPending) {
        throw 'The new lifecycle migration is not present locally as a pending migration. Refusing deployment.'
    }

    Write-Host "`n========== MIGRATION DRY-RUN ==========" -ForegroundColor Cyan
    $dryRunOutput = & supabase db push --dry-run --remote=$projectRef 2>&1
    $dryRunExit = $LASTEXITCODE
    $dryRunText = $dryRunOutput | Out-String
    if ($dryRunExit -ne 0) {
        throw "Supabase migration dry-run failed:`n$dryRunText"
    }
    $pendingFiles = @()
    foreach ($line in $dryRunOutput) {
        $match = [regex]::Match("$line", '^\s*[•*]\s+(?<file>[^\s]+\.sql)\s*$')
        if ($match.Success) { $pendingFiles += $match.Groups['file'].Value }
    }
    if ($pendingFiles.Count -ne 1 -or $pendingFiles[0] -ne $expectedMigration) {
        throw "Unsafe migration dry-run. Expected only '$expectedMigration'; found: $($pendingFiles -join ', ').`n$dryRunText"
    }
    Write-Host $dryRunText

    $confirmation = Read-Host "Type DEPLOY NEXORA DOCUMENT LIFECYCLE to deploy to production project $projectRef"
    if ($confirmation -cne 'DEPLOY NEXORA DOCUMENT LIFECYCLE') {
        throw 'Deployment was not confirmed. Local files and backups remain in place; hosted services were not changed.'
    }

    Write-Host "`n========== DEPLOY EDGE FUNCTION ==========" -ForegroundColor Cyan
    & supabase functions deploy document-cleanup-worker --project-ref $projectRef
    if ($LASTEXITCODE -ne 0) { throw 'Edge Function deployment failed. Database migration was not applied.' }

    Write-Host "`n========== APPLY DATABASE MIGRATION ==========" -ForegroundColor Cyan
    & supabase db push --remote=$projectRef
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed after function deployment. Do not schedule the worker; inspect Supabase migration status.' }

    Write-Host "`n========== FINAL MIGRATION VERIFICATION ==========" -ForegroundColor Cyan
    $finalHistory = & supabase migration list --remote=$projectRef 2>&1
    $finalHistoryExit = $LASTEXITCODE
    if ($finalHistoryExit -ne 0) {
        throw "Could not verify the final remote migration ledger:`n$($finalHistory | Out-String)"
    }
    $targetApplied = $false
    foreach ($line in $finalHistory) {
        $cells = @( ("$line" -split '\|') | ForEach-Object { $_.Trim().Trim([char]96).Trim() } )
        if ($cells.Count -ge 2 -and $cells[0] -eq '202612280003' -and $cells[1] -eq '202612280003') {
            $targetApplied = $true
            break
        }
    }
    if (-not $targetApplied) {
        throw "The lifecycle migration was not confirmed in the hosted ledger:`n$($finalHistory | Out-String)"
    }
    $finalHistory | ForEach-Object { Write-Host $_ }
    Write-Host 'Edge Function deployed and database lifecycle migration applied.' -ForegroundColor Green
    Write-Host 'The worker is NOT scheduled yet. Create the two Vault secrets and run supabase/schedules/document-cleanup-worker.sql once.' -ForegroundColor Yellow
}
finally {
    Pop-Location
}
