[CmdletBinding()]
param(
    [string]$RepoRoot = 'C:\Users\pujar\business-operations-platform'
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

if (-not (Test-Path -LiteralPath $RepoRoot -PathType Container)) {
    throw "Repository root not found: $RepoRoot"
}

Push-Location -LiteralPath $RepoRoot
try {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $desktop = [Environment]::GetFolderPath('Desktop')
    if ([string]::IsNullOrWhiteSpace($desktop) -or -not (Test-Path -LiteralPath $desktop)) {
        $desktop = Join-Path $env:USERPROFILE 'Downloads'
    }
    New-Item -ItemType Directory -Path $desktop -Force | Out-Null
    $reportPath = Join-Path $desktop "Nexora-Workflow-Independent-Gate-$stamp.txt"
    $report = New-Object System.Collections.Generic.List[string]

    function Add-ReportLine {
        param([string]$Value)
        $report.Add($Value)
        Write-Host $Value
    }

    function Invoke-NativeGate {
        param(
            [Parameter(Mandatory = $true)][string]$Name,
            [Parameter(Mandatory = $true)][string]$Executable,
            [string[]]$Arguments = @()
        )

        Add-ReportLine ""
        Add-ReportLine "===== $Name ====="
        Add-ReportLine ("COMMAND: {0} {1}" -f $Executable, ($Arguments -join ' '))

        if (-not (Get-Command $Executable -ErrorAction SilentlyContinue)) {
            Add-ReportLine 'RESULT: SKIPPED - executable not found in PATH.'
            return [pscustomobject]@{ Name = $Name; Status = 'SKIPPED'; ExitCode = $null }
        }

        try {
            $global:LASTEXITCODE = 0
            $lines = & $Executable @Arguments 2>&1
            $exitCode = $LASTEXITCODE
            foreach ($line in $lines) {
                Add-ReportLine ([string]$line)
            }
            if ($null -eq $exitCode) { $exitCode = 0 }
            $status = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
            Add-ReportLine ("RESULT: {0} (exit {1})" -f $status, $exitCode)
            return [pscustomobject]@{ Name = $Name; Status = $status; ExitCode = $exitCode }
        }
        catch {
            Add-ReportLine ("RESULT: ERROR - {0}" -f $_.Exception.Message)
            return [pscustomobject]@{ Name = $Name; Status = 'ERROR'; ExitCode = $null }
        }
    }

    Add-ReportLine 'NEXORA WORKFLOW — INDEPENDENT LOCAL VERIFICATION'
    Add-ReportLine ("Timestamp: {0}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'))
    Add-ReportLine ("Repository: {0}" -f (Get-Location).Path)
    Add-ReportLine 'Safety: this script does not deploy, apply migrations, start Docker/Supabase, or access hosted resources.'

    $results = New-Object System.Collections.Generic.List[object]

    Add-ReportLine ""
    Add-ReportLine '===== TOOL INVENTORY ====='
    foreach ($tool in @('node', 'npm', 'npx', 'git', 'deno', 'docker', 'psql', 'supabase')) {
        $command = Get-Command $tool -ErrorAction SilentlyContinue
        if ($command) {
            Add-ReportLine ("{0}: {1}" -f $tool, $command.Source)
        }
        else {
            Add-ReportLine ("{0}: not found in PATH" -f $tool)
        }
    }

    # Deno was previously reported as installed, so check conventional per-user locations too.
    $denoCandidates = @(
        (Join-Path $env:USERPROFILE '.deno\bin\deno.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Deno\deno.exe'),
        (Join-Path $env:ProgramFiles 'Deno\deno.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) }

    $denoCommand = Get-Command deno -ErrorAction SilentlyContinue
    $denoExe = if ($denoCommand) { $denoCommand.Source } elseif ($denoCandidates.Count -gt 0) { $denoCandidates[0] } else { $null }

    $results.Add((Invoke-NativeGate -Name 'TypeScript project typecheck' -Executable 'npm' -Arguments @('run', 'typecheck')))
    $results.Add((Invoke-NativeGate -Name 'Full Vitest suite' -Executable 'npm' -Arguments @('run', 'test')))
    $results.Add((Invoke-NativeGate -Name 'Project Oxlint' -Executable 'npm' -Arguments @('run', 'lint')))
    $results.Add((Invoke-NativeGate -Name 'Production build' -Executable 'npm' -Arguments @('run', 'build')))

    $workflowPath = Join-Path $RepoRoot 'src\components\workflows'
    $prettierTargets = @()
    if (Test-Path -LiteralPath $workflowPath) {
        $prettierTargets += (Get-ChildItem -LiteralPath $workflowPath -Recurse -File |
            Where-Object { $_.Extension -in '.ts', '.tsx', '.json' } |
            ForEach-Object { $_.FullName.Substring($RepoRoot.Length).TrimStart('\') })
    }
    $workerPath = Join-Path $RepoRoot 'supabase\functions\workflow-worker'
    if (Test-Path -LiteralPath $workerPath) {
        $prettierTargets += (Get-ChildItem -LiteralPath $workerPath -Recurse -File |
            Where-Object { $_.Extension -in '.ts', '.json' } |
            ForEach-Object { $_.FullName.Substring($RepoRoot.Length).TrimStart('\') })
    }
    if (Test-Path -LiteralPath (Join-Path $RepoRoot 'src\lib\backend\workflowAutomation.ts')) {
        $prettierTargets += 'src\lib\backend\workflowAutomation.ts'
    }
    if ($prettierTargets.Count -gt 0) {
        $results.Add((Invoke-NativeGate -Name 'Prettier workflow/backend files' -Executable 'npx' -Arguments (@('prettier', '--check') + $prettierTargets)))
    }

    if ($denoExe) {
        Add-ReportLine ""
        Add-ReportLine ("Deno executable selected: {0}" -f $denoExe)
        $denoVersion = & $denoExe --version 2>&1
        foreach ($line in $denoVersion) { Add-ReportLine ([string]$line) }
        $denoIndex = 'supabase/functions/workflow-worker/index.ts'
        if (Test-Path -LiteralPath (Join-Path $RepoRoot $denoIndex)) {
            $denoResult = & $denoExe check $denoIndex 2>&1
            $denoExit = $LASTEXITCODE
            foreach ($line in $denoResult) { Add-ReportLine ([string]$line) }
            $denoStatus = if ($denoExit -eq 0) { 'PASS' } else { 'FAIL' }
            Add-ReportLine ("Deno check: {0} (exit {1})" -f $denoStatus, $denoExit)
            $results.Add([pscustomobject]@{ Name = 'Deno worker check'; Status = $denoStatus; ExitCode = $denoExit })
        }
        else {
            Add-ReportLine 'Deno check: SKIPPED - worker entry point not found.'
        }
    }
    else {
        Add-ReportLine ''
        Add-ReportLine 'Deno check: NOT RUN - deno.exe was not found in PATH or conventional per-user install locations.'
    }

    $results.Add((Invoke-NativeGate -Name 'Workflow Playwright journeys' -Executable 'npm' -Arguments @('run', 'test:e2e', '--', '--grep', 'workflows')))

    Add-ReportLine ''
    Add-ReportLine '===== STATIC WORKFLOW SAFETY REVIEW (TEXT CHECKS ONLY) ====='
    $migrationPath = Join-Path $RepoRoot 'supabase\migrations\202612290001_workflow_automation_engine.sql'
    $rollbackInMigrations = Test-Path -LiteralPath (Join-Path $RepoRoot 'supabase\migrations\202612290002_workflow_automation_engine_counter.sql')
    $rollbackPath = Join-Path $RepoRoot 'supabase\manual_rollbacks\202612290002_workflow_automation_engine_counter.sql'
    $workerFile = Join-Path $RepoRoot 'supabase\functions\workflow-worker\worker.ts'
    $scheduleFile = Join-Path $RepoRoot 'supabase\schedules\workflow-worker.sql'

    Add-ReportLine ("Forward migration present: {0}" -f (Test-Path -LiteralPath $migrationPath))
    Add-ReportLine ("Rollback accidentally inside migrations folder: {0}" -f $rollbackInMigrations)
    Add-ReportLine ("Manual rollback present: {0}" -f (Test-Path -LiteralPath $rollbackPath))
    Add-ReportLine ("Workflow worker present: {0}" -f (Test-Path -LiteralPath $workerFile))
    Add-ReportLine ("Workflow schedule present: {0}" -f (Test-Path -LiteralPath $scheduleFile))

    if (Test-Path -LiteralPath $migrationPath) {
        $sqlText = Get-Content -LiteralPath $migrationPath -Raw
        Add-ReportLine ("Direct authenticated workflow_runs writes revoked (text check): {0}" -f ($sqlText -match '(?is)revoke\s+insert\s*,\s*update\s*,\s*delete\s+on\s+table\s+public\.workflow_runs\s+from\s+authenticated'))
        Add-ReportLine ("Action claim function present (text check): {0}" -f ($sqlText -match '(?is)function\s+public\.claim_next_workflow_action'))
        Add-ReportLine ("Action lease recovery references actions (text check): {0}" -f ($sqlText -match '(?is)recover_expired_workflow_leases.{0,12000}workflow_execution_actions'))
        Add-ReportLine ("Sequential action-index guard present (text check): {0}" -f ($sqlText -match '(?is)action_index\s*<'))
        Add-ReportLine ("Approval role helper present (text check): {0}" -f ($sqlText -match '(?is)has_org_role\s*\('))
        Add-ReportLine ("Workflow version snapshot insert present (text check): {0}" -f ($sqlText -match '(?is)insert\s+into\s+public\.workflow_versions'))
    }

    if (Test-Path -LiteralPath $workerFile) {
        $workerText = Get-Content -LiteralPath $workerFile -Raw
        Add-ReportLine ("Worker references idempotency key: {0}" -f ($workerText -match 'idempotency_key'))
        Add-ReportLine ("Worker still has direct task table insert (review): {0}" -f ($workerText -match '(?is)from\(["'']tasks["'']\)\s*\.insert'))
        Add-ReportLine ("Worker still has fire-and-forget renewal (review): {0}" -f ($workerText -match '(?is)void\s+admin\.rpc\(["'']renew_workflow_action_lease'))
        Add-ReportLine ("Worker still hardcodes retry true (review): {0}" -f ($workerText -match '(?is)p_retry\s*:\s*true'))
        Add-ReportLine ("Worker contains fake Record workflow execution success (review): {0}" -f ($workerText -match '(?is)Record workflow execution.{0,250}recorded\s*:\s*true'))
    }

    if (Test-Path -LiteralPath (Join-Path $RepoRoot 'src\Dashboard.tsx')) {
        $dashboardText = Get-Content -LiteralPath (Join-Path $RepoRoot 'src\Dashboard.tsx') -Raw
        $runtimeText = ''
        $runtimePath = Join-Path $RepoRoot 'src\components\workflows\runtime.ts'
        if (Test-Path -LiteralPath $runtimePath) { $runtimeText = Get-Content -LiteralPath $runtimePath -Raw }
        Add-ReportLine ("Dashboard still calls local processWorkflowEvent (review): {0}" -f ($dashboardText -match 'processWorkflowEvent'))
        Add-ReportLine ("Local runtime still reads localStorage-backed workflows (review): {0}" -f ($runtimeText -match 'loadWorkflows\('))
    }

    Add-ReportLine ''
    Add-ReportLine '===== GIT WHITESPACE AND WORKTREE ====='
    if (Get-Command git -ErrorAction SilentlyContinue) {
        $gitDiff = & git diff --check 2>&1
        $gitExit = $LASTEXITCODE
        foreach ($line in $gitDiff) { Add-ReportLine ([string]$line) }
        Add-ReportLine ("git diff --check exit: {0}" -f $gitExit)
        $gitStatus = & git status --short 2>&1
        foreach ($line in $gitStatus) { Add-ReportLine ([string]$line) }
    }
    else {
        Add-ReportLine 'Git not found; skipped diff/status.'
    }

    Add-ReportLine ''
    Add-ReportLine '===== DATABASE RUNTIME AVAILABILITY ====='
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    $psqlCmd = Get-Command psql -ErrorAction SilentlyContinue
    $supabaseCmd = Get-Command supabase -ErrorAction SilentlyContinue
    Add-ReportLine ("Docker CLI present: {0}" -f [bool]$dockerCmd)
    Add-ReportLine ("PostgreSQL psql present: {0}" -f [bool]$psqlCmd)
    Add-ReportLine ("Supabase CLI present in PATH: {0}" -f [bool]$supabaseCmd)
    Add-ReportLine 'No local Supabase start/status, database connection, migration execution, or hosted command is run by this script.'

    Add-ReportLine ''
    Add-ReportLine '===== SUMMARY ====='
    foreach ($result in $results) {
        Add-ReportLine ("{0}: {1}{2}" -f $result.Name, $result.Status, $(if ($null -ne $result.ExitCode) { " (exit $($result.ExitCode))" } else { '' }))
    }
    Add-ReportLine ''
    Add-ReportLine 'IMPORTANT: Static text checks are triage signals only, not proof of PostgreSQL correctness, concurrency safety, RLS, or runtime behavior.'
    Add-ReportLine 'IMPORTANT: This script does not modify hosted Supabase or apply/deploy migrations/functions.'

    $report | Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Host ''
    Write-Host "INDEPENDENT REPORT CREATED: $reportPath" -ForegroundColor Green
    Write-Host 'Attach this single TXT report in chat when convenient; it contains command output and no environment-variable values.' -ForegroundColor Cyan
}
finally {
    Pop-Location
}
