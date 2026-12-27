# AI Cleanup (dsh-ai-cleanup)

[中文](README.md) | English

Clean up what AI coding tasks leave behind while keeping the result files. File cleanups go to a quarantine folder first and can be undone.

- **DeepSeek Harness plugin**: sidebar **AI Cleanup** settings page, a cleanup icon on session rows, and a confirmation modal with per-item checkboxes.
- **Cross-agent**: standalone CLI, MCP stdio server, and generic pre/post/stop hooks for Claude Code, Codex, Cursor, Gemini CLI and similar tools.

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

1. Clone this repo, e.g. `git clone https://github.com/<you>/dsh-ai-cleanup.git`
2. In DSH: **Plugins → Add plugin** → choose this local directory (or `dsh plugin --profile <profile> add <local dir>`)
3. Use the sidebar **AI Cleanup** entry. Hover a session row in the workspace list and click the cleanup icon.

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
