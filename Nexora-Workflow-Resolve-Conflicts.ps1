[CmdletBinding()]
param(
    [string]$RepositoryRoot = 'C:\Users\pujar\business-operations-platform',
    [string]$CandidateRoot = 'C:\Users\pujar\AppData\Local\Temp\Nexora-Workflow-Candidate-20261228-224022\candidate'
)

$ErrorActionPreference = 'Stop'

function Copy-NewFileSafely {
    param(
        [Parameter(Mandatory)][string]$Source,
        [Parameter(Mandatory)][string]$Destination
    )

    if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) {
        throw "Required candidate file is missing: $Source"
    }

    $parent = Split-Path -Parent $Destination
    New-Item -ItemType Directory -Path $parent -Force | Out-Null

    if (Test-Path -LiteralPath $Destination -PathType Leaf) {
        $sourceHash = (Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash
        $destHash = (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash
        if ($sourceHash -eq $destHash) {
            Write-Host "UNCHANGED (identical): $Destination" -ForegroundColor DarkGray
            return
        }
        throw "Refusing to overwrite an existing different file: $Destination"
    }

    Copy-Item -LiteralPath $Source -Destination $Destination
    Write-Host "ADDED: $Destination" -ForegroundColor Green
}

if (-not (Test-Path -LiteralPath $RepositoryRoot -PathType Container)) {
    throw "Repository not found: $RepositoryRoot"
}
if (-not (Test-Path -LiteralPath $CandidateRoot -PathType Container)) {
    throw "Staged candidate not found: $CandidateRoot"
}

$RepositoryRoot = (Resolve-Path -LiteralPath $RepositoryRoot).Path
$CandidateRoot = (Resolve-Path -LiteralPath $CandidateRoot).Path

# Resolve the worker merge error as an intentional v2 side-by-side deployment.
# The existing workflow-worker remains untouched. The v2 worker is paired with
# the v2 completion migration and receives its own function name and Cron job.
$v2Function = Join-Path $RepositoryRoot 'supabase\functions\workflow-worker-v2'
Copy-NewFileSafely (Join-Path $CandidateRoot 'supabase\functions\workflow-worker\worker.ts') (Join-Path $v2Function 'worker.ts')
Copy-NewFileSafely (Join-Path $CandidateRoot 'supabase\functions\workflow-worker\index.ts') (Join-Path $v2Function 'index.ts')
Copy-NewFileSafely (Join-Path $CandidateRoot 'supabase\functions\workflow-worker\deno.json') (Join-Path $v2Function 'deno.json')

# Keep the completion migration outside the active migration chain until a
# disposable PostgreSQL run validates it. This deliberately avoids db push.
$reviewMigration = Join-Path $RepositoryRoot 'supabase\review_migrations\202612290002_workflow_engine_completion.sql'
Copy-NewFileSafely (Join-Path $CandidateRoot 'supabase\migrations\202612290002_workflow_engine_completion.sql') $reviewMigration
Copy-NewFileSafely (Join-Path $CandidateRoot 'supabase\verification_workflow_engine_completion.sql') (Join-Path $RepositoryRoot 'supabase\review_migrations\verification_workflow_engine_completion.sql')

# Preserve the rollback in its manual-only directory.
Copy-NewFileSafely (Join-Path $CandidateRoot 'supabase\manual_rollbacks\202612290002_workflow_engine_completion.sql') (Join-Path $RepositoryRoot 'supabase\manual_rollbacks\202612290002_workflow_engine_completion.sql')

# Version the colliding worker test and point it at the isolated v2 worker.
$workerTestSource = Join-Path $CandidateRoot 'src\components\workflows\workflow-worker.test.ts'
if (-not (Test-Path -LiteralPath $workerTestSource -PathType Leaf)) {
    throw "Candidate worker test missing: $workerTestSource"
}
$workerTestText = Get-Content -LiteralPath $workerTestSource -Raw
$workerTestText = $workerTestText.Replace(
    '../../../supabase/functions/workflow-worker/worker',
    '../../../supabase/functions/workflow-worker-v2/worker'
)
$workerTestTarget = Join-Path $RepositoryRoot 'src\components\workflows\workflow-worker-v2.test.ts'
if (Test-Path -LiteralPath $workerTestTarget -PathType Leaf) {
    if ((Get-Content -LiteralPath $workerTestTarget -Raw) -ne $workerTestText) {
        throw "Refusing to overwrite existing v2 worker test: $workerTestTarget"
    }
} else {
    Set-Content -LiteralPath $workerTestTarget -Value $workerTestText -Encoding UTF8
}

# Add the migration contract test under a new name and point it to the
# review-only migration location, not supabase/migrations.
$engineTestSource = Join-Path $CandidateRoot 'src\components\workflows\workflow-engine-completion.test.ts'
if (-not (Test-Path -LiteralPath $engineTestSource -PathType Leaf)) {
    throw "Candidate migration contract test missing: $engineTestSource"
}
$engineTestText = Get-Content -LiteralPath $engineTestSource -Raw
$engineTestText = $engineTestText.Replace(
    'supabase/migrations/202612290002_workflow_engine_completion.sql',
    'supabase/review_migrations/202612290002_workflow_engine_completion.sql'
)
$engineTestTarget = Join-Path $RepositoryRoot 'src\components\workflows\workflow-engine-completion.test.ts'
if (Test-Path -LiteralPath $engineTestTarget -PathType Leaf) {
    if ((Get-Content -LiteralPath $engineTestTarget -Raw) -ne $engineTestText) {
        throw "Refusing to overwrite existing migration test: $engineTestTarget"
    }
} else {
    Set-Content -LiteralPath $engineTestTarget -Value $engineTestText -Encoding UTF8
}

# Version the schedule so it cannot unschedule or replace the existing v1 job.
$scheduleSource = Join-Path $CandidateRoot 'supabase\schedules\workflow-worker.sql'
$scheduleText = Get-Content -LiteralPath $scheduleSource -Raw
$scheduleText = $scheduleText.Replace('nexora-workflow-worker', 'nexora-workflow-worker-v2')
$scheduleText = $scheduleText.Replace('/functions/v1/workflow-worker', '/functions/v1/workflow-worker-v2')
$scheduleText = $scheduleText.Replace('workflow-worker Edge Function', 'workflow-worker-v2 Edge Function')
$scheduleTarget = Join-Path $RepositoryRoot 'supabase\review_schedules\workflow-worker-v2.sql'
if (Test-Path -LiteralPath $scheduleTarget -PathType Leaf) {
    if ((Get-Content -LiteralPath $scheduleTarget -Raw) -ne $scheduleText) {
        throw "Refusing to overwrite existing v2 review schedule: $scheduleTarget"
    }
} else {
    New-Item -ItemType Directory -Path (Split-Path -Parent $scheduleTarget) -Force | Out-Null
    Set-Content -LiteralPath $scheduleTarget -Value $scheduleText -Encoding UTF8
}

# Keep the config fragment separate. Never replace supabase/config.toml.
$configFragment = @'
# Review-only fragment. Merge into supabase/config.toml only after v2 validation.
[functions.workflow-worker-v2]
verify_jwt = false
'@
$configTarget = Join-Path $RepositoryRoot 'supabase\review_config\workflow-worker-v2.toml.fragment'
if (Test-Path -LiteralPath $configTarget -PathType Leaf) {
    if ((Get-Content -LiteralPath $configTarget -Raw).Trim() -ne $configFragment.Trim()) {
        throw "Refusing to overwrite existing v2 config fragment: $configTarget"
    }
} else {
    New-Item -ItemType Directory -Path (Split-Path -Parent $configTarget) -Force | Out-Null
    Set-Content -LiteralPath $configTarget -Value $configFragment -Encoding UTF8
}

$readme = @'
# Nexora workflow engine v2 — isolated local review integration

This operation resolves the prior merge holds by treating the candidate worker as a versioned v2 protocol, not by line-merging incompatible v1/v2 RPC contracts.

- Existing `supabase/functions/workflow-worker` is preserved.
- New `supabase/functions/workflow-worker-v2` is additive and calls the `_v2` RPC contract.
- The completion migration is stored in `supabase/review_migrations`, NOT `supabase/migrations`.
- The worker schedule is stored in `supabase/review_schedules`, uses a unique `nexora-workflow-worker-v2` Cron job and calls `/functions/v1/workflow-worker-v2`.
- The config fragment is stored in `supabase/review_config`; the real config.toml is not replaced.
- The v2 worker test and migration contract test use unique filenames and preserve existing tests.
- The manual rollback remains under `supabase/manual_rollbacks`.

No migration was applied, no schedule SQL was executed, no Edge Function was deployed, and no hosted Supabase resources were contacted.

Before activation, validate the review migration against a disposable PostgreSQL/Supabase database, verify function grants/RLS/tenant isolation, run worker integration tests, and explicitly merge the review schedule/config only after successful validation.
'@
$readmeTarget = Join-Path $RepositoryRoot 'supabase\review_migrations\README-workflow-engine-v2.md'
if (-not (Test-Path -LiteralPath $readmeTarget -PathType Leaf)) {
    Set-Content -LiteralPath $readmeTarget -Value $readme -Encoding UTF8
}

Write-Host ''
Write-Host 'V2 CONFLICT RESOLUTION STAGED' -ForegroundColor Green
Write-Host 'The v1 worker, existing worker test, existing schedule and config.toml were not overwritten.'
Write-Host 'The v2 migration and schedule remain in review-only directories.'
Write-Host 'No database, migration, schedule, deployment or hosted Supabase command was run.'
Write-Host ''

# Run the v2-specific checks. These verify TypeScript/worker contracts only;
# they do not validate PostgreSQL behavior.
Push-Location $v2Function
try {
    deno check --config .\deno.json .\index.ts .\worker.ts
    if ($LASTEXITCODE -ne 0) { throw 'Deno v2 worker check failed.' }
} finally {
    Pop-Location
}

Push-Location $RepositoryRoot
try {
    npx prettier --check `
        'src\components\workflows\workflow-worker-v2.test.ts' `
        'src\components\workflows\workflow-engine-completion.test.ts' `
        'supabase\functions\workflow-worker-v2\index.ts' `
        'supabase\functions\workflow-worker-v2\worker.ts' `
        'supabase\functions\workflow-worker-v2\deno.json'
    if ($LASTEXITCODE -ne 0) { throw 'Prettier check failed for staged v2 files.' }

    npx vitest run `
        'src/components/workflows/workflow-worker-v2.test.ts' `
        'src/components/workflows/workflow-engine-completion.test.ts'
    if ($LASTEXITCODE -ne 0) { throw 'V2 candidate tests failed.' }
} finally {
    Pop-Location
}

Write-Host ''
Write-Host 'V2 LOCAL STAGING AND TARGETED CHECKS COMPLETED.' -ForegroundColor Green
Write-Host 'PostgreSQL validation and activation are still required before deployment.'
