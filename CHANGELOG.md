# Changelog

## 0.2.0

- Per-turn transaction recording for DSH sessions: workspace manifest diff, pre-write backups for `write` / `edit` / `apply_patch`, and before/after environment snapshots (registry uninstall entries, services, scheduled tasks, user/machine environment variables).
- Restore modified files from pre-images (conflict detection: files changed again after the AI edit are skipped).
- Uninstall programs newly installed during a task (quiet/uninstall string, MSI converted to `/x {GUID} /qn /norestart`); uninstall winget / scoop / choco packages parsed from commands.
- Roll back newly added services, scheduled tasks and environment variables.
- Quarantine + undo: file cleanups are moved to `<DSH_HOME>/ai-cleanup/quarantine/` and can be restored from the result view or history; configurable retention (default 7 days).
- Per-item checkboxes and group select-all in the cleanup modal; only selected items are processed.
- "Always keep" paths (`keepPaths`, `*` wildcard) and quarantine retention settings in the UI.
- Cross-agent support: `cli.mjs`, `mcp.mjs` (stdio MCP server), and `hooks/agent-hook.mjs` (pre / post / stop hooks) + `docs/CROSS-AGENT.md`.
- Fixed: downloaded software installed into arbitrary workspace folders (e.g. `cache/R`, `cache/pandoc`) is now detected via tool-call path parsing and listed as "Downloaded software and installers".
- Tests added under `tests/`.

## 0.1.0 / 0.1.1

- Initial DSH plugin: sidebar "AI Cleanup" settings page, session-row hover cleanup icon, confirmation modal, heuristic scan (deps, downloads, caches, temp, processes), added "downloaded software" category and workspace scratch scanning.
