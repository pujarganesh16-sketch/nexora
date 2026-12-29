# Nexora Claude Code Handoff Pack

This pack adds project guidance and a safe local context exporter. It does **not** contain your private Nexora repository source; the exporter collects that source from your Windows working copy.

## 1. Extract the ZIP

Download `Nexora-Claude-Handoff-Pack.zip` from this chat. In File Explorer, right-click it and choose **Extract All**. Extract into your Downloads folder. The expected result is:

`%USERPROFILE%\Downloads\Nexora-Claude-Handoff-Pack\tools\Install-Nexora-Claude-Handoff.ps1`

The archive is intentionally built with the `Nexora-Claude-Handoff-Pack` top-level folder so that this path matches the command below.

## 2. Install the guidance files

Open PowerShell and run:

```powershell
Set-Location 'C:\Users\pujar\business-operations-platform'
& "$env:USERPROFILE\Downloads\Nexora-Claude-Handoff-Pack\tools\Install-Nexora-Claude-Handoff.ps1" -RepositoryRoot (Get-Location).Path
```

If you extract somewhere else, change only the pack path. The installer preserves existing files. If a destination already exists with different content, it writes a `.proposed` copy rather than replacing it.

## 3. Build a curated source snapshot

After installation, run from the repository root:

```powershell
.\tools\Export-Nexora-Claude-Context.ps1
```

The exporter creates a timestamped folder and ZIP under your Documents folder, outside the repository. It includes tracked files and non-ignored untracked project files, including source, tests, configuration, Supabase code and the `candidate`, `nexora_backend_foundation`, and `nexora_documents` reference folders when present.

It deliberately does not copy `.env.local`, `.env`, `.mcp.json`, other `.env.*` files, `.git`, dependency/build directories, or ZIP/archive files. It inventories excluded archives by path, size and SHA-256 so they are not silently forgotten. It flags likely secret patterns and excludes flagged files from the snapshot.

## Important boundaries

- No files are deleted or changed in the original repository.
- The scripts do not stage, commit, push, reset, clean, stash, deploy or alter Supabase.
- The snapshot is a working-tree source collection, not a complete Git object/history bundle. Review and scan Git history separately before publishing or creating a bundle.
- Inspect `COLLECTION-REPORT.md` and `EXCLUDED-FILES.txt` before giving the snapshot to Claude or uploading anything publicly.
