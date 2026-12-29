param(
    [string]$RepositoryRoot = "C:\Users\pujar\business-operations-platform"
)

$ErrorActionPreference = "Stop"

$source = Join-Path $PSScriptRoot "candidate"
if (-not (Test-Path -LiteralPath $source -PathType Container)) {
    throw "Candidate directory not found beside this script. Extract the full ZIP first."
}
if (-not (Test-Path -LiteralPath $RepositoryRoot -PathType Container)) {
    throw "Nexora repository was not found: $RepositoryRoot"
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$stage = Join-Path $env:TEMP "Nexora-Workflow-Candidate-$stamp"
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $stage "candidate") -Recurse -Force

$files = Get-ChildItem -LiteralPath (Join-Path $stage "candidate") -Recurse -File
$manifest = foreach ($file in $files) {
    $hash = Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256
    [PSCustomObject]@{
        RelativePath = $file.FullName.Substring((Join-Path $stage "candidate").Length).TrimStart('\')
        SHA256 = $hash.Hash
        Length = $file.Length
    }
}
$manifest | Export-Csv -NoTypeInformation -Encoding UTF8 -LiteralPath (Join-Path $stage "manifest.csv")

Write-Host "NEXORA WORKFLOW CANDIDATE STAGED" -ForegroundColor Green
Write-Host "Staged copy: $stage" -ForegroundColor Cyan
Write-Host "Files: $($files.Count)"
Write-Host "No existing Nexora source files were overwritten."
Write-Host "Review README.md before merging any candidate file."
explorer.exe $stage
