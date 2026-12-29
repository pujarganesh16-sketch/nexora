#requires -Version 5.1
<#
.SYNOPSIS
  Creates a curated, read-only snapshot of the Nexora Git working tree for Claude Code review.
.DESCRIPTION
  Includes canonical application, tests, Supabase, documentation and project configuration
  from Git's tracked and non-ignored untracked file list. Excludes local credentials,
  MCP config, archives, duplicate bundles, screenshots, generated output and known clutter.
  Writes output beside the repository. Does not stage, commit, push, modify source, or deploy.
#>
[CmdletBinding()]
param(
    [string]$RepositoryRoot = (Get-Location).Path
)

$ErrorActionPreference = 'Stop'
$repoRoot = [System.IO.Path]::GetFullPath($RepositoryRoot)

if (-not (Test-Path -LiteralPath (Join-Path $repoRoot '.git'))) {
    throw "Repository root not found or .git is missing: $repoRoot"
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw 'Git is required but was not found in PATH.'
}

$gitRoot = (& git -C $repoRoot rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $gitRoot) {
    throw 'The specified directory is not a valid Git working tree.'
}
$gitRoot = [System.IO.Path]::GetFullPath($gitRoot.Trim())

# Use Git's index plus non-ignored untracked files. This intentionally does not
# include ignored files such as .env.local, node_modules, dist, or local test output.
$rawPaths = @(& git -C $gitRoot -c core.quotepath=false ls-files --cached --others --exclude-standard 2>$null)
if ($LASTEXITCODE -ne 0) {
    throw 'Could not enumerate tracked and non-ignored untracked files.'
}

$parent = Split-Path -Parent $gitRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outputRoot = Join-Path $parent ("Nexora-Claude-Context-{0}" -f $stamp)
$snapshotRoot = Join-Path $outputRoot 'repository-snapshot'
New-Item -ItemType Directory -Path $snapshotRoot -Force | Out-Null

$included = New-Object 'System.Collections.Generic.List[string]'
$excluded = New-Object 'System.Collections.Generic.List[string]'
$review = New-Object 'System.Collections.Generic.List[string]'

# Only include canonical repository roots and known project-level config/docs.
# This avoids accidentally publishing old root-level ZIPs, repair bundles, or
# duplicate nested project snapshots that happen to be untracked.
$rootFilePatterns = @(
    '^CLAUDE\.md$',
    '^README\.md$',
    '^BACKEND-SETUP\.md$',
    '^INDEPENDENT_AUDIT\.md$',
    '^\.gitignore$',
    '^\.prettierignore$',
    '^\.env\.example$',
    '^package\.json$',
    '^package-lock\.json$',
    '^tsconfig(?:\.[^/]+)?\.json$',
    '^(?:vite|vitest|playwright|eslint|postcss|tailwind)\.config\.[^/]+$',
    '^index\.html$',
    '^components\.json$',
    '^\.npmrc$',
    '^\.nvmrc$'
)

$textExtensions = @(
    '.ts','.tsx','.js','.jsx','.mjs','.cjs','.json','.jsonc','.md','.mdx','.txt',
    '.sql','.toml','.yaml','.yml','.xml','.html','.css','.scss','.sass','.less',
    '.ps1','.sh','.bat','.cmd','.env','.example','.gitignore','.prettierignore',
    '.lock','.d.ts'
)
$secretPatterns = @(
    'sb_secret_[A-Za-z0-9_-]{20,}',
    'github_pat_[A-Za-z0-9_]{25,}',
    '\bgh[pousr]_[A-Za-z0-9]{25,}\b',
    '\bxox[baprs]-[A-Za-z0-9-]{15,}\b',
    '-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
    '\bAKIA[0-9A-Z]{16}\b',
    '(?i)service_role.{0,80}eyJ[A-Za-z0-9_-]{30,}'
)

foreach ($entry in ($rawPaths | Sort-Object -Unique)) {
    if ([string]::IsNullOrWhiteSpace($entry)) { continue }
    $relative = $entry.Replace('\','/').TrimStart('/')
    $baseName = [System.IO.Path]::GetFileName($relative)

    # Hard exclusions for secrets, credentials, and local developer state.
    if ($relative -match '(^|/)\.env($|\.)' -and $relative -ne '.env.example') {
        $excluded.Add("$relative`tlocal environment/credential file")
        continue
    }
    if ($relative -match '(^|/)\.mcp\.json$|(^|/)\.vscode/settings\.json$') {
        $excluded.Add("$relative`tsensitive or machine-specific local configuration")
        continue
    }
    if ($relative -match '(^|/)(node_modules|dist|dist-ssr|coverage|playwright-report|test-results|blob-report|\.git)(/|$)') {
        $excluded.Add("$relative`tgenerated or Git-internal directory")
        continue
    }
    if ($relative -match '(^|/)Screenshots(/|$)|(^|/)\.playwright(/|$)') {
        $excluded.Add("$relative`thistorical screenshots/test cache")
        continue
    }
    if ($relative -match '\.(zip|7z|rar|tar|gz|tgz|bak|old|log)$') {
        $excluded.Add("$relative`tarchive, backup, or log")
        continue
    }
    if ($relative -match '(^|/)(candidate|business-operations-platform|nexora_backend_foundation(?: \(\d+\))?|nexora_documents|nexora-documents-module|nexora-document-lifecycle-bundle)(/|$)') {
        $excluded.Add("$relative`thistorical duplicate/staging tree; canonical source is maintained elsewhere")
        continue
    }
    if ($relative -match '(^|/)(?:desktop\.ini|\.DS_Store)$|(^|/)nexora-terminal-repair\.ps1$|(^|/)install-backend-foundation\.ps1$|(^|/)Install-NexoraDocumentLifecycle\.ps1$') {
        $excluded.Add("$relative`tmachine-specific or temporary repair/installer artifact")
        continue
    }
    if ($relative -match '^(?:erspujar|t |upabase|README\.txt$|MANIFEST\.sha256\.txt$|SHA256SUMS\.txt$)') {
        $excluded.Add("$relative`taccidental shell artifact or historical manifest")
        continue
    }

    # Limit inclusion to canonical source roots, useful GitHub automation/editor
    # recommendations, and known root-level project configuration.
    $inCanonicalTree = $relative -match '^(src|public|tests|supabase|docs)/'
    $inGithubWorkflow = $relative -match '^\.github/workflows/'
    $isEditorRecommendation = $relative -eq '.vscode/extensions.json'
    $isRootFile = $false
    if ($relative -notmatch '/') {
        foreach ($pattern in $rootFilePatterns) {
            if ($relative -match $pattern) { $isRootFile = $true; break }
        }
    }
    if (-not ($inCanonicalTree -or $inGithubWorkflow -or $isEditorRecommendation -or $isRootFile)) {
        $excluded.Add("$relative`toutside approved canonical project paths")
        continue
    }

    # A repair helper inside an otherwise includable directory is still excluded.
    if ($baseName -match '(?i)(terminal-repair|workflow-local-gate|Stage-Nexora|Resolve-Conflicts)') {
        $excluded.Add("$relative`ttemporary repair/reconciliation helper")
        continue
    }

    $sourcePath = Join-Path $gitRoot ($relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
        $excluded.Add("$relative`tpath unavailable at export time")
        continue
    }

    $item = Get-Item -LiteralPath $sourcePath -Force
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        $excluded.Add("$relative`treparse point/symlink requires manual review")
        continue
    }
    if ($item.Length -gt 50MB) {
        $excluded.Add("$relative`texceeds 50 MiB; review separately")
        continue
    }

    # Scan likely text files for a limited set of high-confidence credential forms.
    # Any match excludes the entire file and records only the path, never the secret.
    $extension = [System.IO.Path]::GetExtension($sourcePath).ToLowerInvariant()
    $isLikelyText = ($textExtensions -contains $extension) -or ($baseName -in @('.gitignore','.prettierignore','.env.example'))
    if ($isLikelyText -and $item.Length -le 5MB) {
        $content = [System.IO.File]::ReadAllText($sourcePath)
        $foundSecret = $false
        foreach ($pattern in $secretPatterns) {
            if ([regex]::IsMatch($content, $pattern)) { $foundSecret = $true; break }
        }
        if ($foundSecret) {
            $review.Add("$relative`thigh-confidence secret pattern detected; excluded; inspect and rotate if genuine")
            continue
        }
    }

    $destinationPath = Join-Path $snapshotRoot ($relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    $destinationDirectory = Split-Path -Parent $destinationPath
    if (-not (Test-Path -LiteralPath $destinationDirectory)) {
        New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
    }
    Copy-Item -LiteralPath $sourcePath -Destination $destinationPath -Force
    $included.Add($relative)
}

# Write auditable manifests. No file contents or matched secret values are logged.
$includedReport = foreach ($relative in $included) {
    $path = Join-Path $snapshotRoot ($relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    [pscustomobject]@{ Path = $relative; SHA256 = $hash; Bytes = (Get-Item -LiteralPath $path).Length }
}
$includedReport | Export-Csv -LiteralPath (Join-Path $outputRoot 'included-files.csv') -NoTypeInformation -Encoding UTF8
$excluded | Set-Content -LiteralPath (Join-Path $outputRoot 'excluded-files.txt') -Encoding UTF8
$review | Set-Content -LiteralPath (Join-Path $outputRoot 'secret-review-required.txt') -Encoding UTF8

$summary = @(
    'NEXORA CLAUDE CONTEXT SNAPSHOT',
    "Created: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')",
    "Repository: $gitRoot",
    "Branch: $(& git -C $gitRoot branch --show-current)",
    "HEAD: $(& git -C $gitRoot rev-parse --short HEAD)",
    "Included files: $($included.Count)",
    "Excluded files: $($excluded.Count)",
    "Files requiring secret review: $($review.Count)",
    '',
    'This snapshot does not contain the .git directory and does not preserve Git history.',
    'It does not stage, commit, push, modify the source repository, or deploy anything.',
    'The secret scan uses limited high-confidence patterns and is not a complete security audit.',
    'Review included-files.csv, excluded-files.txt, and secret-review-required.txt before publication.'
)
$summary | Set-Content -LiteralPath (Join-Path $outputRoot 'SNAPSHOT-REPORT.txt') -Encoding UTF8

# Create ZIP with .NET so hidden files such as .github and .gitignore are retained.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zipPath = Join-Path $parent ("Nexora-Claude-Context-{0}.zip" -f $stamp)
if (Test-Path -LiteralPath $zipPath) { throw "Output archive already exists: $zipPath" }
$archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    $allFiles = Get-ChildItem -LiteralPath $outputRoot -File -Recurse
    foreach ($file in $allFiles) {
        $entryName = $file.FullName.Substring($outputRoot.Length).TrimStart('\','/').Replace('\','/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally {
    $archive.Dispose()
}

Write-Host ''
Write-Host 'NEXORA SNAPSHOT CREATED' -ForegroundColor Green
Write-Host ("Folder: {0}" -f $outputRoot)
Write-Host ("ZIP:    {0}" -f $zipPath)
Write-Host ("Included files: {0}" -f $included.Count)
Write-Host ("Excluded files: {0}" -f $excluded.Count)
Write-Host ("Secret-review exclusions: {0}" -f $review.Count) -ForegroundColor Yellow
Write-Host 'No Git staging, commit, push, source modification, or deployment was performed.' -ForegroundColor Cyan
