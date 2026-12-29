NEXORA DOCUMENTS MODULE
=======================

What this adds
--------------
- IndexedDB-backed file storage using database nexora.documents.v1.
- Documents library at the existing /app/documents route.
- Upload, download, PDF/image preview, rename/edit metadata.
- Folders, categories, tags, search, filters and sorting.
- Optional links to existing Customers and Tasks records.
- Archive/restore, delete confirmation, version history and activity history.
- Playwright tests for persistence, editing, filtering, archive/restore,
  deletion, version history and automated accessibility checks.

Apply
-----
1. Extract the full ZIP.
2. Keep the extracted nexora_documents folder intact.
3. Run apply-documents-module.ps1 from the extracted folder.

The script verifies:
- Current branch is feat/workflow-automation.
- HEAD starts with aa7225a.
- Working tree is clean.
- Dashboard integration anchors are unique.

It then copies the source files, integrates Documents into Dashboard.tsx,
formats only the new files and Dashboard.tsx, runs npm run check:all,
checks the Git diff and commits only the Documents module files if all checks pass.

If tests fail, the script leaves the changes in place and uncommitted for review.
It does not push to GitHub or install/upgrade dependencies.

Storage note
------------
Document file contents and prior versions are stored in browser IndexedDB.
This is local to the browser profile/device. It is not a secure shared repository,
backup system, access-controlled multi-user document service or cloud sync.
