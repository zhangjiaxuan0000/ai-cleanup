# 在其他 Agent 中使用（跨 Agent）

清理引擎在 `index.js`（纯 Node ESM，只依赖 Node 内置模块，无 DSH 依赖）。除了 DSH 插件界面，还提供：

- **CLI**：`cli.mjs`
- **MCP 服务器**：`mcp.mjs`（任何 MCP 客户端可接入）
- **通用 hook**：`hooks/agent-hook.mjs`（Claude Code、Codex、Cursor、Gemini CLI、Copilot CLI 等支持命令 hook 的 Agent）

以下命令都假设你已经在仓库目录里（`cd <仓库目录>`），或把 `<仓库目录>` 换成绝对路径。

## 1. CLI（最简单）

```bash
# 列出可清理的会话（DSH 会话 + 外部 Agent 用 hook 记录下来的会话）
node cli.mjs sessions

# 只读预览（每项带 id）
node cli.mjs preview --session session-xxxx

# 清理（必须 --yes 明确确认；--select 只清指定 id，逗号分隔）
node cli.mjs clean --session session-xxxx --yes
node cli.mjs clean --session session-xxxx --yes --select "f:D:/AI Work/cache/R"

# 撤销上一次清理（文件类从隔离区还原）
node cli.mjs undo --id clean-xxxx

# 清理历史
node cli.mjs history
```

环境变量 `DSH_HOME` 可指向别的数据目录（默认 `%USERPROFILE%\.dsh`）。

## 2. 接入外部 Agent（记录 + 清理）

`hooks/agent-hook.mjs` 读取 Agent 通过 stdin 传入的 hook JSON（`session_id`/`sessionId`/`conversation_id`、`cwd`、`tool_input` 等字段名都兼容）：

- **pre**（工具调用前）：给工作目录拍文件清单基线；对 `file_path`/`path`/patch 文本里的目标文件保存写前备份；首次调用时抓一份环境快照（注册表卸载项、服务、计划任务、环境变量）。
- **post**（工具调用后）：对比文件清单，把新建/修改/删除与写前备份追加进该会话的记录。
- **stop**（会话/回合结束）：重新抓环境快照，与基线对比，得到新装程序、新服务、新计划任务、环境变量变化。

记录完成后用 CLI 找到 `ext:<agent>:<session>` 并 preview / clean：

```bash
node cli.mjs sessions
node cli.mjs preview --session ext:claude:abc123
node cli.mjs clean   --session ext:claude:abc123 --yes
```

### 示例：Claude Code

在 `~/.claude/settings.json`（或项目 `.claude/settings.json`）的 `hooks` 里加三项（把 `<仓库目录>` 换成本仓库的实际路径，注意反斜杠转义或改用 `/`）：

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "*", "hooks": [ { "type": "command", "command": "node \"<仓库目录>/hooks/agent-hook.mjs\" --agent claude --pre" } ] }
    ],
    "PostToolUse": [
      { "matcher": "*", "hooks": [ { "type": "command", "command": "node \"<仓库目录>/hooks/agent-hook.mjs\" --agent claude --post" } ] }
    ],
    "Stop": [
      { "matcher": "*", "hooks": [ { "type": "command", "command": "node \"<仓库目录>/hooks/agent-hook.mjs\" --agent claude --stop" } ] }
    ]
  }
}
```

其它支持命令 hook 的 Agent 一样：`--pre` 挂到工具调用前事件、`--post` 挂到工具调用后事件、`--stop` 挂到结束/停止事件（没有 stop 事件时，可在结束时手动执行一次 `--stop`），`--agent <名字>` 随意取。
如果 payload 里带 `hook_event_name`，不传 `--pre/--post/--stop` 时脚本也会自动识别 Pre/Post/Stop 事件。

注意：

- hook 永远以退出码 0 静默结束，不会阻断 Agent。
- 外部 hook 每次工具调用都会完整扫一次工作目录并写基线文件，大仓库会变慢；建议只在需要的项目启用。
- 外部 hook 的写前备份只针对 write/edit/patch 类工具参数里的目标文件；shell 命令改写的原文件不还原（与 DSH 版一致）。
- 环境快照只在首个 pre 抓一次、stop 时对比，因此只覆盖这一整段运行期间的系统变化。
- 非 Windows 平台上环境快照返回空；只有 DSH 会话能享受完整的 Windows 特性（进程扫描、程序卸载、系统回滚）。

## 3. MCP 服务器

`mcp.mjs` 是 stdio MCP 服务器（换行分隔 JSON-RPC 2.0），工具列表：

| 工具 | 说明 |
|---|---|
| `ai_cleanup_list_sessions` | 列出可清理会话（含外部会话 `ext:*`） |
| `ai_cleanup_preview` | 只读预览某个会话留下的东西（每项带 id） |
| `ai_cleanup_clean` | 清理；需要 `confirm: true`（必须来自用户确认），可带 `selection` id 数组 |
| `ai_cleanup_undo` | 撤销某次清理（从隔离区还原文件） |
| `ai_cleanup_history` | 清理历史 |

在任意 MCP 客户端里把它作为 stdio 服务器加入，例如：

```json
{
  "mcpServers": {
    "ai-cleanup": {
      "command": "node",
      "args": ["<仓库目录>/mcp.mjs"],
      "env": { "DSH_HOME": "C:\\Users\\<你>\\.dsh" }
    }
  }
}
```

Agent 调用 `ai_cleanup_clean` 时，`confirm: true` 必须由用户在被 Agent 询问后给出，不应由 Agent 自行填 true。

## 4. 各能力在不同 Agent 下的可用性

| 能力 | DSH 插件 | 其它 Agent（hook + CLI/MCP） |
|---|---|---|
| 清理依赖/缓存/临时文件/下载软件 | ✅ | ✅（文件差异来自 hook 记录；旧会话无记录则无法扫） |
| 还原被修改的原文件 | ✅（write/edit/apply_patch） | ✅（write/edit/patch 类工具参数） |
| 残留进程 | ✅ | ❌（外部记录里没有进程基线） |
| 卸载新装程序 | ✅（注册表快照差异） | ✅（stop 时的环境快照差异） |
| 回滚服务/计划任务/环境变量 | ✅ | ✅（stop 时的环境快照差异） |
| 历史会话（无记录）启发式扫描 | ✅ | ❌（外部会话必须有 hook 记录） |
| 图形界面（侧边栏/会话行图标/设置页） | ✅ | ❌（用 CLI / MCP） |
