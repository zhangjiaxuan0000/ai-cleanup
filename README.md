# AI Cleanup（ai-cleanup）

[中文](README.md) | [English](README.en.md)

**不只是 DeepSeek Harness 的插件**——任何能运行命令或接 MCP 的 AI 编程 Agent 都能用：Claude Code、Codex、Cursor、Gemini CLI、Copilot CLI、DeepSeek Harness 等。

把 AI 编程任务留下的“过程垃圾”清干净，结果文件保留；文件类清理先进隔离区，可撤销。

- **跨 Agent（通用）**：独立的 CLI、MCP 服务器、通用 pre/post/stop hook
- **DeepSeek Harness 插件（可选，原生界面）**：侧边栏「AI 清理」设置页 + 会话行清理图标 + 确认弹窗（逐项勾选）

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

1. 克隆本仓库到任意目录：`git clone https://github.com/zhangjiaxuan0000/ai-cleanup.git`
2. 在 DSH 的「插件 → 添加插件」里选择这个本地目录（或 `dsh plugin --profile <profile> add <本地目录>`）

#### 快速上手（DSH）

1. 点侧边栏 **AI 清理** → 设置页。九个开关默认全开：依赖与构建产物 / 下载的软件与安装包 / 下载文件 / 工具缓存 / 临时文件 / 残留进程 / 还原被修改的原文件 / 卸载新装程序 / 还原系统项。在「更多设置」里还可以填「永远保留的路径」和「隔离区保留天数」。
2. 回到对话/工作区列表，把鼠标悬停到要清理的任务（会话）行上，行尾会多出一个**垃圾桶**图标（tooltip「清理任务残留」），点它。
3. 弹窗先只读扫描，再按分类列出这次任务能清掉的东西：每个分类有「全选/取消全选」复选框，每个条目有单独的复选框；底部显示「已选 N 项、M 个进程，预计释放 X」。不想清的直接取消勾选。
4. 点「确认清理」：文件类先移入隔离区（不直接删），程序/系统项尝试卸载或还原；完成后显示释放了多少、有没有失败项。
5. 结果页有「撤销这次清理」；设置页「最近清理记录」里每条也能点「撤销」，从隔离区还原文件类（默认保留 7 天）。
6. 正在运行的会话不能清理：确认按钮会禁用，并提示等它结束后再清理。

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
也就是：在它的 hook 配置里挂上 `--pre` / `--post` / `--stop` 三个命令（Claude Code 等配置示例见 CROSS-AGENT.md），之后 `node cli.mjs sessions` 找到 `ext:<agent>:<session>`，再 preview / clean。

## 常见问题（FAQ）

- **「Token 自动续期」是什么？需要管吗？** 那是 GitHub CLI（`gh`）的登录机制，和本插件无关：`gh auth login` 拿到的 OAuth token 有有效期，gh 用 refresh token 自动续期，所以推代码时不用反复登录。可以在 GitHub 的 Settings → Applications → GitHub CLI 随时撤销，或执行 `gh auth logout`。
- **用插件需要 GitHub 账号或 gh 吗？** 不需要；gh 只是发布/更新本仓库用的工具。
- **会删掉我的成果文件吗？** 不会进清单：只列过程产物（依赖/缓存/临时/下载的软件/能对应到任务的进程），文档、图片、视频等结果文件不在其中；「永远保留的路径」可以再排除指定路径。
- **为什么确认按钮是灰的？** 任务还在运行中，或者你没有勾选任何条目。
- **误删了怎么办？** 文件类在完成页或设置页清理记录里点「撤销」从隔离区还原；程序卸载、系统项还原、结束进程不可撤销。
- **别的 Agent 留下的垃圾能清吗？** 旧的 DSH 会话按时间窗口启发式扫描；外部 Agent 需要先用 hook 记录过（`ext:*` 会话）。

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
