[CmdletBinding()]
param(
    [string]$RepositoryRoot = 'C:\Users\pujar\business-operations-platform',
    [string]$CandidateRoot = 'C:\Users\pujar\AppData\Local\Temp\Nexora-Workflow-Candidate-20261228-224022\candidate',
    [string]$BaseArchive = ''
)

$ErrorActionPreference = 'Stop'

function Find-BaseArchive {
    param([string]$ExplicitPath)

    if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
        if (-not (Test-Path -LiteralPath $ExplicitPath -PathType Leaf)) {
            throw "Base archive not found: $ExplicitPath"
        }
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }

    $candidates = @(
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Nexora-Workflow-Updated-20261228-210705.zip'),
        (Join-Path (Join-Path $env:USERPROFILE 'OneDrive\Desktop') 'Nexora-Workflow-Updated-20261228-210705.zip'),
        (Join-Path $env:USERPROFILE 'Downloads\Nexora-Workflow-Updated-20261228-210705.zip')
    )

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }

    throw 'Could not locate Nexora-Workflow-Updated-20261228-210705.zip. Supply -BaseArchive explicitly.'
}

function Invoke-GitMergeFile {
    param(
        [string]$CurrentFile,
        [string]$BaseFile,
        [string]$CandidateFile,
        [string]$OutputFile
    )

    $git = Get-Command git.exe -ErrorAction Stop
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $git.Source
    $psi.Arguments = 'merge-file --stdout --diff3 "' + $CurrentFile + '" "' + $BaseFile + '" "' + $CandidateFile + '"'
    $psi.WorkingDirectory = (Split-Path -Parent $CurrentFile)
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $psi
    [void]$process.Start()
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    $process.WaitForExit()
    $stdout = $stdoutTask.Result
    $stderr = $stderrTask.Result

    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($OutputFile, $stdout, $encoding)

    return [PSCustomObject]@{
        ExitCode = $process.ExitCode
        Error = $stderr
    }
}

if (-not (Test-Path -LiteralPath $RepositoryRoot -PathType Container)) {
    throw "Repository folder not found: $RepositoryRoot"
}
if (-not (Test-Path -LiteralPath $CandidateRoot -PathType Container)) {
    throw "Staged candidate folder not found: $CandidateRoot"
}

$RepositoryRoot = (Resolve-Path -LiteralPath $RepositoryRoot).Path
$CandidateRoot = (Resolve-Path -LiteralPath $CandidateRoot).Path
$BaseArchive = Find-BaseArchive -ExplicitPath $BaseArchive

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$desktop = [Environment]::GetFolderPath('Desktop')
$outputRoot = Join-Path $desktop "Nexora-Workflow-3Way-Reconciliation-$stamp"
$baseRoot = Join-Path $env:TEMP "Nexora-Workflow-Base-$stamp"
$mergedRoot = Join-Path $outputRoot 'review-candidate'
$conflictRoot = Join-Path $outputRoot 'conflicts'

New-Item -ItemType Directory -Path $outputRoot,$baseRoot,$mergedRoot,$conflictRoot -Force | Out-Null
Expand-Archive -LiteralPath $BaseArchive -DestinationPath $baseRoot -Force

$gitCommand = Get-Command git.exe -ErrorAction SilentlyContinue
if (-not $gitCommand) { throw 'git.exe is required for a safe three-way merge.' }

$results = New-Object System.Collections.Generic.List[object]
$utf8 = New-Object System.Text.UTF8Encoding($false)

$candidateFiles = @(Get-ChildItem -LiteralPath $CandidateRoot -Recurse -File)
foreach ($candidateFile in $candidateFiles) {
    $relative = $candidateFile.FullName.Substring($CandidateRoot.Length).TrimStart([char[]]@('\','/'))
    $relativeWindows = $relative -replace '/', '\'
    $candidatePath = $candidateFile.FullName

    # Config fragments are always merged manually; never replace supabase/config.toml.
    if ($relativeWindows -eq 'supabase\config.toml.fragment') {
        $dest = Join-Path $mergedRoot 'supabase\config.toml.fragment'
        New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
        Copy-Item -LiteralPath $candidatePath -Destination $dest -Force
        $results.Add([PSCustomObject]@{ File=$relativeWindows; Status='CONFIG FRAGMENT - MANUAL MERGE ONLY'; Output=$dest; Notes='Do not replace the existing supabase/config.toml.' })
        continue
    }

    $basePath = Join-Path $baseRoot $relativeWindows
    $currentPath = Join-Path $RepositoryRoot $relativeWindows

    # The candidate's new migration is deliberately copied to a review-only path.
    $isMigration = $relativeWindows -match '^supabase\\migrations\\.*\.sql$'
    $outputRelative = $relativeWindows
    if ($isMigration) { $outputRelative = Join-Path 'HOLD-NEW-MIGRATIONS' $relativeWindows }

    $dest = Join-Path $mergedRoot $outputRelative
    New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null

    $baseExists = Test-Path -LiteralPath $basePath -PathType Leaf
    $currentExists = Test-Path -LiteralPath $currentPath -PathType Leaf

    if (-not $baseExists -and -not $currentExists) {
        Copy-Item -LiteralPath $candidatePath -Destination $dest -Force
        $status = if ($isMigration) { 'NEW MIGRATION - HELD OUTSIDE ACTIVE MIGRATIONS' } else { 'NEW CANDIDATE FILE' }
        $notes = 'No base/current collision. Review before copying into repository.'
    }
    elseif (-not $baseExists -and $currentExists) {
        $status = 'NEW FILE COLLIDES WITH CURRENT FILE - HOLD'
        $notes = 'No common base exists. Not auto-merged.'
        $conflictDest = Join-Path $conflictRoot $relativeWindows
        New-Item -ItemType Directory -Path (Split-Path -Parent $conflictDest) -Force | Out-Null
        Copy-Item -LiteralPath $candidatePath -Destination $conflictDest -Force
        $notes += " Candidate copy: $conflictDest"
    }
    elseif ($baseExists -and -not $currentExists) {
        $status = 'CURRENT FILE MISSING - POSSIBLE LOCAL DELETION - HOLD'
        $notes = 'Candidate not restored automatically because the current deletion may be intentional.'
        $conflictDest = Join-Path $conflictRoot $relativeWindows
        New-Item -ItemType Directory -Path (Split-Path -Parent $conflictDest) -Force | Out-Null
        Copy-Item -LiteralPath $candidatePath -Destination $conflictDest -Force
    }
    else {
        $candidateHash = (Get-FileHash -LiteralPath $candidatePath -Algorithm SHA256).Hash
        $currentHash = (Get-FileHash -LiteralPath $currentPath -Algorithm SHA256).Hash
        if ($candidateHash -eq $currentHash) {
            Copy-Item -LiteralPath $currentPath -Destination $dest -Force
            $status = 'IDENTICAL TO CURRENT - CURRENT PRESERVED'
            $notes = 'No merge required.'
        }
        else {
            $merge = Invoke-GitMergeFile -CurrentFile $currentPath -BaseFile $basePath -CandidateFile $candidatePath -OutputFile $dest
            if ($merge.ExitCode -eq 0) {
                $status = 'THREE-WAY MERGED CLEANLY - REVIEW'
                $notes = 'Output combines current changes and candidate changes; not applied to repository.'
            }
            elseif ($merge.ExitCode -eq 1) {
                $status = 'MERGE CONFLICT - MANUAL RESOLUTION REQUIRED'
                $conflictDest = Join-Path $conflictRoot $relativeWindows
                New-Item -ItemType Directory -Path (Split-Path -Parent $conflictDest) -Force | Out-Null
                Copy-Item -LiteralPath $dest -Destination $conflictDest -Force
                $notes = 'Conflict markers retained in review-candidate and copied to conflicts folder.'
            }
            else {
                $status = 'GIT MERGE ERROR - HOLD'
                $notes = $merge.Error
                if ([string]::IsNullOrWhiteSpace($notes)) { $notes = "git merge-file exit code $($merge.ExitCode)" }
            }
        }
    }

    $results.Add([PSCustomObject]@{
        File = $relativeWindows
        Status = $status
        Output = $dest
        Notes = $notes
    })
}

$reportPath = Join-Path $outputRoot 'RECONCILIATION-REPORT.txt'
$results | Format-Table File,Status -AutoSize | Out-String -Width 240 | Set-Content -LiteralPath $reportPath -Encoding UTF8
$results | Export-Csv -LiteralPath (Join-Path $outputRoot 'RECONCILIATION-REPORT.csv') -NoTypeInformation -Encoding UTF8

$summary = @(
    'NEXORA WORKFLOW THREE-WAY RECONCILIATION',
    "Repository: $RepositoryRoot",
    "Candidate: $CandidateRoot",
    "Base archive: $BaseArchive",
    "Generated: $(Get-Date -Format o)",
    'SAFETY: No repository files were modified. No database, Supabase, migration, schedule, or deployment commands were run.',
    'The base is the 21:07 uploaded source archive. Files changed locally after that snapshot are preserved in the three-way merge output.',
    'New migrations are held under review-candidate\HOLD-NEW-MIGRATIONS and are not copied to the active supabase/migrations directory.',
    'Config fragments remain separate and must be merged into the existing config.toml manually.',
    '',
    'COUNTS',
    "Total candidate files: $($results.Count)",
    "Clean three-way merges: $(@($results | Where-Object Status -like 'THREE-WAY MERGED CLEANLY*').Count)",
    "Conflicts: $(@($results | Where-Object Status -like '*CONFLICT*').Count)",
    "New files: $(@($results | Where-Object Status -like 'NEW CANDIDATE FILE').Count)",
    "Held migrations: $(@($results | Where-Object Status -like 'NEW MIGRATION*').Count)",
    '',
    'Review RECONCILIATION-REPORT.txt and all files under conflicts before applying any change.'
)
$summary | Set-Content -LiteralPath (Join-Path $outputRoot 'README.txt') -Encoding UTF8

Write-Host ''
Write-Host 'THREE-WAY RECONCILIATION COMPLETED' -ForegroundColor Green
Write-Host "Output: $outputRoot" -ForegroundColor Cyan
Write-Host "Files examined: $($results.Count)"
Write-Host "Clean merges: $(@($results | Where-Object Status -like 'THREE-WAY MERGED CLEANLY*').Count)"
Write-Host "Conflicts: $(@($results | Where-Object Status -like '*CONFLICT*').Count)"
Write-Host 'The live repository was NOT modified.'
Write-Host 'No migration or hosted Supabase command was run.'
Get-Content -LiteralPath $reportPath
explorer.exe $outputRoot
