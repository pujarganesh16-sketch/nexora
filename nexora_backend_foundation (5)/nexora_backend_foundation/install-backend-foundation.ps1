$ErrorActionPreference = "Stop"

$projectRoot = (Get-Location).Path
$packageRoot = $PSScriptRoot

Write-Host "Nexora backend foundation installer" -ForegroundColor Cyan
Write-Host "Project: $projectRoot"
Write-Host "Package: $packageRoot"

if (!(Test-Path -LiteralPath (Join-Path $projectRoot "package.json"))) {
    throw "Run this script from the Nexora project root (package.json was not found)."
}
if (!(Test-Path -LiteralPath (Join-Path $projectRoot "src\main.tsx"))) {
    throw "Expected src\main.tsx. No files were copied."
}
foreach ($required in @("src", "supabase")) {
    if (!(Test-Path -LiteralPath (Join-Path $packageRoot $required))) {
        throw "Package is missing '$required'. Re-extract the complete ZIP."
    }
}

$packageJson = Get-Content -LiteralPath (Join-Path $projectRoot "package.json") -Raw | ConvertFrom-Json
foreach ($dependency in @("@supabase/supabase-js", "zod")) {
    $installed = $packageJson.dependencies.PSObject.Properties.Name -contains $dependency
    if (!$installed) {
        throw "Dependency '$dependency' is missing from package.json. Run: npm install @supabase/supabase-js zod"
    }
}

$copyPlans = @()
foreach ($folder in @("src", "supabase")) {
    $sourceRoot = Join-Path $packageRoot $folder
    $targetRoot = Join-Path $projectRoot $folder
    foreach ($file in Get-ChildItem -LiteralPath $sourceRoot -File -Recurse) {
        $relative = $file.FullName.Substring($sourceRoot.Length).TrimStart([char[]]@('\', '/'))
        $destination = Join-Path $targetRoot $relative
        $copyPlans += [pscustomobject]@{
            Source = $file.FullName
            Destination = $destination
            Relative = Join-Path $folder $relative
        }
    }
}

$conflicts = @()
foreach ($item in $copyPlans) {
    if (Test-Path -LiteralPath $item.Destination) {
        $existingHash = (Get-FileHash -LiteralPath $item.Destination -Algorithm SHA256).Hash
        $sourceHash = (Get-FileHash -LiteralPath $item.Source -Algorithm SHA256).Hash
        if ($existingHash -ne $sourceHash) {
            $conflicts += $item.Relative
        }
    }
}
if ($conflicts.Count -gt 0) {
    Write-Host "Conflicting files found. Nothing has been copied:" -ForegroundColor Yellow
    $conflicts | ForEach-Object { Write-Host " - $_" }
    throw "Resolve these conflicts before running the installer again. Existing files were preserved."
}

$copied = 0
$alreadyPresent = 0
foreach ($item in $copyPlans) {
    if (Test-Path -LiteralPath $item.Destination) {
        $alreadyPresent++
        continue
    }
    $parent = Split-Path -Parent $item.Destination
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    Copy-Item -LiteralPath $item.Source -Destination $item.Destination
    $copied++
}

$gitignore = Join-Path $projectRoot ".gitignore"
if (Test-Path -LiteralPath $gitignore) {
    $ignoreText = Get-Content -LiteralPath $gitignore -Raw
    if ($ignoreText -notmatch '(?m)^\.env\.local/?$') {
        Add-Content -LiteralPath $gitignore -Value "`n# Local backend credentials`n.env.local"
    }
} else {
    Set-Content -LiteralPath $gitignore -Value ".env.local`n" -Encoding UTF8
}

Write-Host "`nBackend foundation files installed." -ForegroundColor Green
Write-Host "New files copied: $copied"
Write-Host "Identical files already present: $alreadyPresent"
Write-Host "Existing conflicting files overwritten: 0"
Write-Host "`.env.local` is ignored by Git."
Write-Host "`nNext: configure Supabase, run the SQL migration, then wire the shell into src\main.tsx."
Write-Host "Do not overwrite main.tsx; its existing router/providers must be preserved."
