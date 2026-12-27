# AI Cleanup (ai-cleanup)

[中文](README.md) | English

**Not a DeepSeek Harness–only plugin** — it works with any AI coding agent that can run commands or connect to an MCP server: Claude Code, Codex, Cursor, Gemini CLI, Copilot CLI, DeepSeek Harness and more.

Clean up what AI coding tasks leave behind while keeping the result files. File cleanups go to a quarantine folder first and can be undone.

- **Cross-agent (generic)**: standalone CLI, MCP stdio server, and generic pre/post/stop hooks.
- **DeepSeek Harness plugin (optional native UI)**: sidebar **AI Cleanup** settings page, a cleanup icon on session rows, and a confirmation modal with per-item checkboxes.

## What it cleans

- Dependency and build folders (`node_modules`, `.venv`, `__pycache__`, `.next`, `build`/`dist`/`target` next to a project marker, …)
- Downloaded software and installers (paths parsed from `dst=`, `out=`, `/DIR=`, `-OutFile`, … in tool calls)
- New files created during the task in Downloads, tool caches (uv/pip/npm/pnpm/yarn/Playwright/HuggingFace), DSH temp/scratch
- Stray processes started during the task that still match the workspace
- **Restores original files** edited through `write` / `edit` / `apply_patch` (pre-write backup + conflict check)
- Uninstalls programs installed during the task (registry uninstall-key snapshot diff) and winget / scoop / choco packages
- Rolls back services, scheduled tasks and environment variables added during the task (snapshot diff)
- **Quarantine**: file cleanups are moved into `<DSH_HOME>/ai-cleanup/quarantine/` and can be undone from the result view or cleanup history; purged after 7 days by default
- **Keep paths**: one path per line in settings, `*` wildcard supported

## Screenshots

| Settings | Cleanup modal |
|---|---|
| ![settings](assets/screenshots/settings.png) | ![cleanup](assets/screenshots/cleanup-dialog.png) |
| Session row hover | More settings |
| ![session row](assets/screenshots/session-row.png) | ![more settings](assets/screenshots/more-settings.png) |

## Install / use

### As a DeepSeek Harness plugin

1. Clone this repo, e.g. `git clone https://github.com/zhangjiaxuan0000/ai-cleanup.git`
2. In DSH: **Plugins → Add plugin** → choose this local directory (or `dsh plugin --profile <profile> add <local dir>`)
3. Use the sidebar **AI Cleanup** entry.

#### Quick start (DSH)

1. Open **AI Cleanup** in the sidebar. Nine switches are on by default: dependencies/build output, downloaded software & installers, downloads, tool caches, temp files, stray processes, restore modified files, uninstall new programs, roll back system items. Under **More settings** set "always keep" paths and the quarantine retention days.
2. Go back to the conversation/workspace list, hover a session row and click the **trash-can icon** at the end of the row (tooltip "Clean this task's leftovers").
3. The modal scans read-only and lists what can be cleaned, grouped. Every group has a select-all checkbox and every item has its own checkbox; the footer shows the selected count and estimated space. Uncheck anything you want to keep.
4. Click **Clean now**: files are moved to a quarantine folder first; programs/system items are uninstalled/rolled back. The result shows freed space and failures.
5. The result view has **Undo this cleanup**; each entry in the settings' cleanup history also has an Undo button (quarantine keeps files 7 days by default).
6. A running session cannot be cleaned — the confirm button is disabled with a hint.

### With other agents

See [docs/CROSS-AGENT.md](docs/CROSS-AGENT.md):

```bash
node cli.mjs sessions
node cli.mjs preview --session <id>
node cli.mjs clean --session <id> --yes
node cli.mjs undo --id <cleanupId>
node mcp.mjs                                                 # stdio MCP server
node hooks/agent-hook.mjs --agent claude --pre|--post|--stop # generic hook
```

Sessions recorded by hooks show up as `ext:<agent>:<session id>` and can be cleaned with the CLI or MCP tools.
Wire `--pre` / `--post` / `--stop` into the agent's hook config (examples in CROSS-AGENT.md), then `node cli.mjs sessions`, preview and clean.

## FAQ

- **What is the "refreshing token" thing?** It belongs to the GitHub CLI (`gh`), not this plugin: `gh auth login` gives an OAuth token with an expiry and a refresh token that `gh` uses to renew it automatically, so you don't re-login when pushing. Revoke it anytime under GitHub Settings → Applications → GitHub CLI, or run `gh auth logout`.
- **Do I need a GitHub account or gh to use the plugin?** No.
- **Will my result files be deleted?** They are not on the list: only process artifacts are listed (dependencies, caches, temp files, downloaded software, matching processes). Documents, images and videos are not included; "always keep" paths exclude more.
- **Why is the confirm button greyed out?** The task is still running, or nothing is selected.
- **I cleaned something by mistake?** Use Undo in the result view or cleanup history (files only; program uninstalls, system rollbacks and killed processes are not undoable).
- **Can it clean leftovers from other agents?** Old DSH sessions use the heuristic time-window scan; external agents need hook-recorded sessions (`ext:*`).

## How it decides

- Old DSH sessions: heuristic scan using the `turn/start`–`turn/end` window from the session log + file mtimes + name rules.
- New DSH sessions (since v0.2): per user turn, a workspace manifest diff, pre-write backups for `write/edit/apply_patch`, and before/after snapshots of uninstall entries, services, scheduled tasks and environment variables.
- External agents: per-tool-call manifest diff + pre-write backups from hooks; environment snapshot on first pre and diff on stop.

## Limitations

- **Windows-focused**: process scanning, program uninstall and system rollback rely on PowerShell / `sc` / `schtasks` / `taskkill` and Windows path parsing. On other platforms only file cleanup works.
- Only files edited by `write/edit/apply_patch` have pre-write backups; original files rewritten by shell commands are not restored.
- Program uninstalls, system rollbacks and process kills are **not undoable**; quarantine undo only covers files.
- External agents have no process baseline; the external hook scans the whole workspace on every tool call, which can be slow for large repos.
- Files of the same kind that you created yourself inside the task window may be listed — review the list before confirming.
- External side effects (messages, pushes, uploads, orders) cannot be rolled back.

## Data location

`<DSH_HOME>/ai-cleanup/` (default `%USERPROFILE%\.dsh\ai-cleanup\`): `settings.json`, `history.json`, `transactions/`, `blobs/`, `quarantine/`, `agents/`.

## Development / tests

```bash
node tests/selftest.mjs
node tests/events-selftest.mjs
# or
npm test
```

Requires Node.js 18+.

## License

MIT — see [LICENSE](LICENSE).
