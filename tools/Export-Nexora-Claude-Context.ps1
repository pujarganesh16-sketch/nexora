[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$RepositoryRoot = (Get-Location).Path,
    [Parameter(Mandatory = $false)]
    [string]$OutputRoot = (Join-Path $env:USERPROFILE 'Documents\Nexora-Claude-Exports')
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath $RepositoryRoot).Path
$git = Get-Command git -ErrorAction SilentlyContinue
if ($null -eq $git) { throw 'Git was not found on PATH.' }
$top = (& git -C $repo rev-parse --show-toplevel 2>$null | Select-Object -First 1)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($top)) {
    throw "RepositoryRoot is not inside a Git repository: $repo"
}
$repo = (Resolve-Path -LiteralPath $top).Path

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$folderName = "Nexora-Claude-Context-$stamp"
$stage = Join-Path $OutputRoot $folderName
$null = New-Item -ItemType Directory -Path $stage -Force
$sourceRoot = Join-Path $stage 'repository-working-tree'
$null = New-Item -ItemType Directory -Path $sourceRoot -Force

$included = New-Object 'System.Collections.Generic.List[string]'
$excluded = New-Object 'System.Collections.Generic.List[string]'
$flagged = New-Object 'System.Collections.Generic.List[string]'
$errors = New-Object 'System.Collections.Generic.List[string]'

# Keep the file selection explicit and conservative. Git returns tracked files plus
# non-ignored untracked files; ignored local secrets/dependencies are not enumerated.
$rawPaths = @(& git -C $repo -c core.quotepath=false ls-files --cached --others --exclude-standard 2>$null)
if ($LASTEXITCODE -ne 0) { throw 'git ls-files failed; no export was created.' }

$secretPatterns = @(
    '(?i)-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----',
    '(?i)\bservice_role\s*[:=]\s*["''][^"'']{12,}',
    '(?i)\b(access_token|refresh_token|client_secret|api[_-]?key|secret_key|password)\s*[:=]\s*["''][^"'']{12,}',
    '(?i)\b(sb_secret_[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b',
    '(?i)\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b'
)
$skipDirectoryNames = @('node_modules', 'dist', 'build', 'coverage', '.next', '.vite', '.cache', 'playwright-report', 'test-results', '.turbo')
$archiveExtensions = @('.zip', '.7z', '.rar', '.tar', '.gz', '.tgz')

foreach ($relative in $rawPaths) {
    if ([string]::IsNullOrWhiteSpace($relative)) { continue }
    $relative = $relative.Trim()
    $normalized = $relative.Replace('/', '\')
    $parts = $normalized.Split('\')
    $leaf = [System.IO.Path]::GetFileName($normalized)
    $extension = [System.IO.Path]::GetExtension($leaf).ToLowerInvariant()

    if ($parts | Where-Object { $skipDirectoryNames -contains $_ }) {
        $excluded.Add("DIRECTORY\t$relative")
        continue
    }
    if ($normalized -match '(^|\\)\.git(\\|$)') {
        $excluded.Add("GIT-METADATA\t$relative")
        continue
    }
    if ($leaf -match '^(\.env($|\.)|\.mcp\.json$)' -and $leaf -ne '.env.example') {
        $excluded.Add("SENSITIVE-CONFIG-EXCLUDED\t$relative")
        continue
    }
    if ($archiveExtensions -contains $extension) {
        $fullArchive = Join-Path $repo $normalized
        if (Test-Path -LiteralPath $fullArchive -PathType Leaf) {
            $archiveInfo = Get-Item -LiteralPath $fullArchive
            $archiveHash = (Get-FileHash -LiteralPath $fullArchive -Algorithm SHA256).Hash
            $excluded.Add(("ARCHIVE-INVENTORY\t{0}\t{1}\t{2}" -f $relative, $archiveInfo.Length, $archiveHash))
        }
        continue
    }
    if ($leaf -match 'WORKTREE STATUS|DENO V2 WORKER CHECK|^upabasefunctionsworkflow-worker-v2') {
        $excluded.Add("SUSPICIOUS-ARTIFACT-EXCLUDED\t$relative")
        continue
    }

    $fullPath = Join-Path $repo $normalized
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        $excluded.Add("MISSING-AT-EXPORT\t$relative")
        continue
    }

    # Scan textual files only. Binary files are copied unless excluded by policy.
    $isText = $extension -in @('.ts','.tsx','.js','.jsx','.mjs','.cjs','.json','.jsonc','.md','.txt','.sql','.ps1','.yml','.yaml','.toml','.html','.css','.scss','.sh','.xml','.env') -or $leaf -in @('Dockerfile','.gitignore','.prettierignore','.gitattributes','Makefile')
    if ($isText) {
        try {
            $content = Get-Content -LiteralPath $fullPath -Raw -ErrorAction Stop
            $matchesSecret = $false
            foreach ($pattern in $secretPatterns) {
                if ($content -match $pattern) { $matchesSecret = $true; break }
            }
            if ($matchesSecret) {
                $flagged.Add($relative)
                $excluded.Add("SECRET-PATTERN-FLAGGED-EXCLUDED\t$relative")
                continue
            }
        }
        catch {
            $errors.Add("Could not read text file: $relative — $($_.Exception.Message)")
            continue
        }
    }

    $destination = Join-Path $sourceRoot $normalized
    $destinationDirectory = Split-Path -Parent $destination
    if (-not (Test-Path -LiteralPath $destinationDirectory)) {
        $null = New-Item -ItemType Directory -Path $destinationDirectory -Force
    }
    try {
        Copy-Item -LiteralPath $fullPath -Destination $destination -Force
        $included.Add($relative)
    }
    catch {
        $errors.Add("Could not copy file: $relative — $($_.Exception.Message)")
    }
}

# Record useful Git metadata without bundling .git objects or copying credentials.
$metadata = Join-Path $stage 'git-metadata'
$null = New-Item -ItemType Directory -Path $metadata -Force
$gitCommands = @(
    @{ Name = 'status-short.txt'; Args = @('status','--short','--branch','--untracked-files=all') },
    @{ Name = 'branches.txt'; Args = @('branch','-vv','--no-color') },
    @{ Name = 'remotes.txt'; Args = @('remote','-v') },
    @{ Name = 'recent-commits.txt'; Args = @('--no-pager','log','--oneline','--decorate','-30') },
    @{ Name = 'diff-stat.txt'; Args = @('--no-pager','diff','--stat') },
    @{ Name = 'tracked-diff-stat.txt'; Args = @('--no-pager','diff','--cached','--stat') }
)
foreach ($command in $gitCommands) {
    $outPath = Join-Path $metadata $command.Name
    $output = & git -C $repo @($command.Args) 2>&1
    $output | Out-File -LiteralPath $outPath -Encoding utf8
}

# Hash all copied files; this supports integrity checks after transfer.
$manifestPath = Join-Path $stage 'SHA256-MANIFEST.txt'
$manifest = New-Object 'System.Collections.Generic.List[string]'
Get-ChildItem -LiteralPath $stage -File -Recurse | Where-Object { $_.FullName -ne $manifestPath } | Sort-Object FullName | ForEach-Object {
    $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
    $relative = $_.FullName.Substring($stage.Length).TrimStart('\')
    $manifest.Add("$hash  $relative")
}
$manifest | Out-File -LiteralPath $manifestPath -Encoding utf8

$report = @()
$report += '# Nexora Claude Context Collection Report'
$report += ''
$report += "- Created: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')"
$report += "- Source repository: $repo"
$report += "- Files copied: $($included.Count)"
$report += "- Files excluded/inventoried: $($excluded.Count)"
$report += "- Files flagged by conservative secret-pattern scan: $($flagged.Count)"
$report += "- Copy/read errors: $($errors.Count)"
$report += ''
$report += '## Limitations'
$report += '- This is a curated working-tree snapshot, not a full Git history bundle.'
$report += '- The secret scan is heuristic and is not a substitute for Gitleaks or a full history scan.'
$report += '- Archives are inventoried but not copied or unpacked.'
$report += '- Review excluded files and flagged files before sharing or publishing.'
$report += ''
$report += '## Included paths'
$report += $included | ForEach-Object { "- $_" }
$report += ''
$report += '## Flagged paths (excluded)'
$report += $flagged | ForEach-Object { "- $_" }
$report += ''
$report += '## Errors'
$report += $errors | ForEach-Object { "- $_" }
$report | Out-File -LiteralPath (Join-Path $stage 'COLLECTION-REPORT.md') -Encoding utf8
$excluded | Out-File -LiteralPath (Join-Path $stage 'EXCLUDED-FILES.txt') -Encoding utf8

$zipPath = Join-Path $OutputRoot "$folderName.zip"
if (Test-Path -LiteralPath $zipPath) { throw "Output ZIP already exists: $zipPath" }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host ''
Write-Host 'Nexora context export complete' -ForegroundColor Cyan
Write-Host "Folder: $stage"
Write-Host "ZIP:    $zipPath"
Write-Host "Copied: $($included.Count); excluded/inventoried: $($excluded.Count); flagged: $($flagged.Count); errors: $($errors.Count)"
Write-Host 'Review COLLECTION-REPORT.md, EXCLUDED-FILES.txt and SHA256-MANIFEST.txt before sharing.' -ForegroundColor Yellow
Write-Host 'No original repository files were changed. No Git/Supabase operation was performed.' -ForegroundColor Green
