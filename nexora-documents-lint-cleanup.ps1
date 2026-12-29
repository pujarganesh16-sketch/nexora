$ErrorActionPreference = "Stop"
Set-Location "C:\Users\pujar\business-operations-platform"

$documentsPath = "src\components\documents\documents-module.tsx"
$packagePath = "package.json"
$duplicatePath = "nexora_documents\src\components\documents\documents-module.tsx"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupRoot = "_backups\documents-lint-cleanup-$timestamp"
$stageRoot = ".nexora-documents-stage-$timestamp"

foreach ($path in @($documentsPath, $packagePath)) {
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Required file not found: $path"
    }
}

# Preserve the exact originals first.
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
Copy-Item -LiteralPath $documentsPath -Destination (Join-Path $backupRoot "documents-module.tsx")
Copy-Item -LiteralPath $packagePath -Destination (Join-Path $backupRoot "package.json")

$nodeScript = @'
const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const documentsPath = path.join(root, "src/components/documents/documents-module.tsx");
const packagePath = path.join(root, "package.json");
const duplicatePath = path.join(root, "nexora_documents/src/components/documents/documents-module.tsx");
const stageRoot = path.join(root, process.env.NEXORA_STAGE);

let source = fs.readFileSync(documentsPath, "utf8").replace(/\r\n/g, "\n");
const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));

function replaceExactlyOnce(text, expression, replacement, description) {
  const matches = [...text.matchAll(new RegExp(expression.source, expression.flags.includes("g") ? expression.flags : expression.flags + "g"))];
  if (matches.length !== 1) {
    throw new Error(`Expected one ${description}; found ${matches.length}. No files have been replaced.`);
  }
  return text.replace(expression, () => replacement);
}

console.log("[1/4] Correcting initial document refresh.");

const refreshPattern = /  const refreshDocuments = useCallback\(async \(\) => \{\s*try \{\s*setError\(""\)\s*const rows = await listDocuments\(\)\s*setDocuments\(rows\)\s*\} catch \(cause\) \{\s*setError\(cause instanceof Error \? cause\.message : "Unable to load the document library\."\)\s*\} finally \{\s*setLoading\(false\)\s*\}\s*\}, \[\]\)/gs;

const refreshReplacement = `  const refreshDocuments = useCallback(async () => {
    try {
      const rows = await listDocuments()
      setDocuments(rows)
      setError("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load the document library.")
    } finally {
      setLoading(false)
    }
  }, [])`;

source = replaceExactlyOnce(source, refreshPattern, refreshReplacement, "refreshDocuments function");

console.log("[2/4] Moving preview URL creation to the user action.");

const previewEffectPattern = /  useEffect\(\(\) => \{\s*if \(dialog === "preview" && selectedDocument\) \{\s*const url = URL\.createObjectURL\(selectedDocument\.blob\)\s*setPreviewUrl\(url\)\s*return \(\) => \{\s*URL\.revokeObjectURL\(url\)\s*\}\s*\}\s*setPreviewUrl\(""\)\s*return undefined\s*\}, \[dialog, selectedDocument\]\)/gs;

const previewEffectReplacement = `  useEffect(() => {
    if (!previewUrl) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])`;

source = replaceExactlyOnce(source, previewEffectPattern, previewEffectReplacement, "preview URL effect");

const openPreviewPattern = /  function openPreview\(record: DocumentRecord\) \{\s*setSelectedDocument\(record\)\s*setDialog\("preview"\)\s*\}/gs;

const openPreviewReplacement = `  function openPreview(record: DocumentRecord) {
    const url = URL.createObjectURL(record.blob)
    setPreviewUrl(url)
    setSelectedDocument(record)
    setDialog("preview")
  }

  function closePreview() {
    setDialog(null)
    setSelectedDocument(null)
    setPreviewUrl("")
  }`;

source = replaceExactlyOnce(source, openPreviewPattern, openPreviewReplacement, "openPreview handler");

// The preview backdrop is the closest matching backdrop handler before
// the preview dialog's uniquely named section.
const previewSectionMarker = 'aria-label={`Preview ${selectedDocument.name}`}';
const previewSectionIndex = source.indexOf(previewSectionMarker);
if (previewSectionIndex < 0) throw new Error("Preview section marker was not found.");

const backdropAction = "if (event.target === event.currentTarget) setDialog(null)";
const backdropIndex = source.lastIndexOf(backdropAction, previewSectionIndex);
if (backdropIndex < 0) throw new Error("Preview backdrop close handler was not found.");
source = source.slice(0, backdropIndex) +
  "if (event.target === event.currentTarget) closePreview()" +
  source.slice(backdropIndex + backdropAction.length);

const previewCloseMarker = 'aria-label="Close preview"';
const previewCloseIndex = source.indexOf(previewCloseMarker);
if (previewCloseIndex < 0) throw new Error("Preview close button was not found.");

const oldCloseClick = "onClick={() => setDialog(null)}";
const closeClickIndex = source.indexOf(oldCloseClick, previewCloseIndex);
if (closeClickIndex < 0) throw new Error("Preview close button handler was not found.");
source = source.slice(0, closeClickIndex) +
  "onClick={closePreview}" +
  source.slice(closeClickIndex + oldCloseClick.length);

console.log("[3/4] Excluding the duplicate extracted folder from lint.");

if (!packageJson.scripts || typeof packageJson.scripts.lint !== "string") {
  throw new Error("The package lint script could not be found.");
}

if (!packageJson.scripts.lint.includes("nexora_documents/**")) {
  packageJson.scripts.lint += ' --ignore-pattern "nexora_documents/**"';
}

// Verify the actual warning patterns are gone and preview lifecycle is safe.
if (/setError\(""\)\s*const rows = await listDocuments\(\)/.test(source)) {
  throw new Error("Synchronous state reset still precedes the document fetch.");
}
if (/useEffect\(\(\) => \{\s*if \(dialog === "preview"/.test(source)) {
  throw new Error("Preview effect still derives state by setting previewUrl.");
}
if (!source.includes("function closePreview()") || !source.includes("onClick={closePreview}")) {
  throw new Error("Preview close handler cleanup is incomplete.");
}
if (!packageJson.scripts.lint.includes("nexora_documents/**")) {
  throw new Error("Duplicate extracted folder is not excluded from lint.");
}

if (fs.existsSync(duplicatePath)) {
  const originalHash = require("node:crypto").createHash("sha256").update(fs.readFileSync(documentsPath)).digest("hex");
  const duplicateHash = require("node:crypto").createHash("sha256").update(fs.readFileSync(duplicatePath)).digest("hex");
  if (originalHash === duplicateHash) {
    console.log("Confirmed: extracted Documents file is byte-identical; preserving it outside the app lint scan.");
  } else {
    console.log("Extracted Documents file differs from the application copy; leaving it untouched.");
  }
}

console.log("[4/4] Creating staged files for Prettier validation.");
fs.mkdirSync(stageRoot, { recursive: true });
fs.writeFileSync(path.join(stageRoot, "documents-module.tsx"), source, "utf8");
fs.writeFileSync(path.join(stageRoot, "package.json"), JSON.stringify(packageJson, null, 2) + "\n", "utf8");
console.log("Staging complete. Original source files have not been changed.");
'@

$tempScript = Join-Path $env:TEMP "nexora-documents-lint-$timestamp.cjs"
$env:NEXORA_STAGE = $stageRoot

[System.IO.File]::WriteAllText(
    $tempScript,
    $nodeScript,
    (New-Object System.Text.UTF8Encoding($false))
)

try {
    Write-Host "`nPreparing the two warning fixes..." -ForegroundColor Cyan
    & node.exe $tempScript
    if ($LASTEXITCODE -ne 0) {
        throw "Source preparation failed. Original files remain unchanged."
    }
}
finally {
    Remove-Item $tempScript -Force -ErrorAction SilentlyContinue
    Remove-Item Env:\NEXORA_STAGE -ErrorAction SilentlyContinue
}

$stagedDocuments = Join-Path $stageRoot "documents-module.tsx"
$stagedPackage = Join-Path $stageRoot "package.json"

try {
    Write-Host "`nValidating staged files with Prettier..." -ForegroundColor Cyan
    & npx.cmd prettier --write $stagedDocuments $stagedPackage
    if ($LASTEXITCODE -ne 0) {
        throw "Prettier rejected the staged files. Original files remain unchanged."
    }

    Copy-Item -LiteralPath $stagedDocuments -Destination $documentsPath -Force
    Copy-Item -LiteralPath $stagedPackage -Destination $packagePath -Force
}
finally {
    if (Test-Path -LiteralPath $stageRoot) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force
    }
}

Write-Host "`nRunning Oxlint..." -ForegroundColor Cyan
& npm.cmd run lint
if ($LASTEXITCODE -ne 0) {
    throw "Lint did not pass. Backup: $backupRoot"
}

Write-Host "`nRunning the full quality pipeline..." -ForegroundColor Cyan
& npm.cmd run check:all
if ($LASTEXITCODE -ne 0) {
    throw "The full quality pipeline failed. Backup: $backupRoot"
}

Write-Host "`n========== DOCUMENTS LINT CLEANUP PASSED ==========" -ForegroundColor Green
Write-Host "Refresh state update moved after awaited repository read."
Write-Host "Preview URL created in the open action and revoked on close/unmount."
Write-Host "Duplicate extracted folder excluded from lint; no files deleted."
Write-Host "Backup: $backupRoot"
Write-Host "No Git commit created."
Write-Host "`n========== GIT STATUS ==========" -ForegroundColor Cyan
git status --short --branch
