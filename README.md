# AI Cleanup（dsh-ai-cleanup）

[中文](README.md) | [English](README.en.md)

把 AI 编程任务留下的“过程垃圾”清干净，结果文件保留；文件类清理先进隔离区，可撤销。

- **DeepSeek Harness 插件**：侧边栏「AI 清理」设置页 + 会话行清理图标 + 确认弹窗（逐项勾选）
- **跨 Agent**：独立的 CLI、MCP 服务器、通用 pre/post/stop hook，可用于 Claude Code、Codex、Cursor、Gemini CLI 等

## 它能清什么

- 依赖与构建产物（`node_modules`、`.venv`、`__pycache__`、`.next`、有项目标记的 `build`/`dist`/`target` 等）
- 下载的软件与安装包（解析工具调用里的 `dst=`、`out=`、`/DIR=`、`-OutFile` 等路径）
- 下载目录、工具缓存（uv/pip/npm/pnpm/yarn/Playwright/HuggingFace）、DSH 临时目录/scratch 中任务期间新增的文件
- 残留进程（任务期间启动、仍匹配该工作目录的进程）
- 还原 `write` / `edit` / `apply_patch` 改过的原文件（写前备份 + 冲突检测）
- 卸载任务期间新装的程序（注册表卸载项快照差异）、winget / scoop / choco 包
- 回滚任务期间新增的服务、计划任务、环境变量（快照差异）
- **隔离区**：文件类先移入 `<DSH_HOME>/ai-cleanup/quarantine/`，完成页或清理记录里可「撤销」；默认保留 7 天
- **保留规则**：设置页「永远保留的路径」支持每行一个路径 + `*` 通配

## 截图

| 设置页 | 清理确认弹窗 |
|---|---|
| ![设置页](assets/screenshots/settings.png) | ![清理弹窗](assets/screenshots/cleanup-dialog.png) |
| 会话行悬停出现清理图标 | 更多设置 |
| ![会话行](assets/screenshots/session-row.png) | ![更多设置](assets/screenshots/more-settings.png) |

## 安装 / 使用

### 作为 DeepSeek Harness 插件

1. 克隆本仓库到任意目录，例如 `git clone https://github.com/<你的用户名>/dsh-ai-cleanup.git`
2. 在 DSH 的「插件 → 添加插件」里选择这个本地目录（或 `dsh plugin --profile <profile> add <本地目录>`）
3. 侧边栏出现「AI 清理」入口；在任务（会话）行上悬停后点清理图标打开确认弹窗

> 注：DSH 版本的会话右键菜单入口在部分版本上未显示，悬停清理图标始终可用。

### 用于其它 Agent

见 [docs/CROSS-AGENT.md](docs/CROSS-AGENT.md)：

```bash
node cli.mjs sessions                 # 列出可清理会话（DSH + 外部 Agent 记录）
node cli.mjs preview --session <id>   # 只读预览
node cli.mjs clean --session <id> --yes
node cli.mjs undo --id <cleanupId>
node mcp.mjs                          # stdio MCP 服务器
node hooks/agent-hook.mjs --agent claude --pre|--post|--stop   # 通用 hook
```

外部 Agent 的会话在记录后形如 `ext:claude:<session_id>`，用 CLI / MCP 清理。

## 判定方式

- DSH 旧会话：按会话日志里的 `turn/start`–`turn/end` 时间窗口 + 修改时间 + 文件名规则启发式扫描。
- DSH 新记录（v0.2 起）：每个用户回合做工作区文件清单 diff、`write/edit/apply_patch` 写前备份、回合前后环境快照差异，得到精确的新建/修改/删除、新程序与系统项。
- 外部 Agent：hook 做每个工具调用前后的文件清单 diff + 写前备份；首次 pre 抓环境快照，stop 时对比。

## 限制

- 目前以 **Windows** 为主：进程扫描、程序卸载、服务/计划任务/环境变量回滚依赖 PowerShell / `sc` / `schtasks` / `taskkill` 与 Windows 路径解析；其他系统只能做文件类清理。
- 只有 `write/edit/apply_patch` 改过的原文件有写前备份；shell 命令改写的原文件不还原。
- 程序卸载、系统项还原、结束进程**不可撤销**；隔离区撤销只覆盖文件类。
- 外部 Agent 没有进程快照能力；外部 hook 每个工具调用全量扫一次工作目录，大仓库会慢。
- 时间窗口内你自己产生的同类文件也可能被列出，确认前请扫一眼清单。
- 外部网络副作用（发消息、push、上传、下单）无法回滚。

## 数据位置

`<DSH_HOME>/ai-cleanup/`（默认 `%USERPROFILE%\.dsh\ai-cleanup\`）：

- `settings.json` 设置
- `history.json` 清理记录
- `transactions/` DSH 回合记录（v0.2 起）
- `blobs/` 写前备份（按 SHA-256 存储）
- `quarantine/` 隔离区
- `agents/` 外部 Agent 的记录

## 开发 / 测试

```bash
node tests/selftest.mjs          # 清理/选择/隔离区/撤销/还原/保留路径
node tests/events-selftest.mjs   # Host 事件接线、写前备份、清单 diff
# 或
npm test
```

需要 Node.js 18+。

## License

MIT，见 [LICENSE](LICENSE)。
