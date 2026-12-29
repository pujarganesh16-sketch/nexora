# Nexora Claude Code Handoff Pack

This pack adds repository context and a safe exporter for the real Nexora checkout. It does **not** contain the complete application source because the local Windows working tree is not mounted in this chat. The exporter gathers the actual local source files from that checkout.

## Contents
- `CLAUDE.md` — persistent repository guidance for Claude Code.
- `docs/engineering/PROJECT-HANDOFF-2026-12-29.md` — product and engineering history.
- `docs/engineering/REPOSITORY-STATE-2026-12-29.md` — supplied local/remote Git state and file-curation notes.
- `docs/engineering/BACKEND-AND-WORKFLOW-STATUS.md` — known Supabase and workflow status, limitations, and blockers.
- `docs/engineering/PUBLIC-REPOSITORY-SECURITY.md` — public GitHub publication controls.
- `tools/Export-Nexora-Claude-Context.ps1` — PowerShell 5.1-compatible curated source snapshot exporter.

## Install into the local repository
1. Extract this ZIP into a temporary folder, for example `Downloads\Nexora-Claude-Handoff-Pack`.
2. Open PowerShell 5.1 and run the installer below. It copies only these handoff files into the repository and refuses to overwrite any existing file with different contents.

```powershell
Set-Location 'C:\Users\pujar\business-operations-platform'
& (Join-Path $env:USERPROFILE 'Downloads\Nexora-Claude-Handoff-Pack\tools\Install-Nexora-Claude-Handoff.ps1') -RepositoryRoot (Get-Location).Path
```

If you extracted the ZIP somewhere else, adjust the installer path.

## Build the actual source snapshot
From PowerShell 5.1:

```powershell
Set-Location 'C:\Users\pujar\business-operations-platform'
.\tools\Export-Nexora-Claude-Context.ps1
```

The script creates a timestamped folder and ZIP **beside** the repository, not inside it. It uses Git's tracked plus non-ignored untracked file list, includes canonical source/config/docs/test/Supabase paths, excludes known backup clutter and sensitive local configuration, performs a limited high-confidence secret-pattern scan, and writes a SHA-256 manifest plus included/excluded file reports.

The export is for inspection/handoff. It does not stage, commit, push, delete, modify, or deploy anything. It does not preserve Git history; Git history remains in the original `.git` directory and should be transferred through a reviewed Git reconciliation process.

## Important
The exporter is conservative but is not a substitute for Gitleaks or a complete manual review. Inspect its excluded-file report and secret-scan report. Do not publish until current staged files and all Git history have been scanned. The GitHub repository is public.
