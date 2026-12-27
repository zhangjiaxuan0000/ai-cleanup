window.__ModuleLoader__.load({
  id: 'dsh-ai-cleanup',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const NS = 'ai-cleanup'
    const PANEL_ID = 'ai-cleanup'
    const API_PATH = '/api/ai-cleanup/api'

    // ------------------------------------------------------------ locale

    const zh = {
      'panel.label': 'AI 清理',
      'page.title': 'AI 清理',
      'page.subtitle': '把任务留下的依赖、缓存、下载文件和后台进程清干净，成果文件保留。',
      'page.loading': '正在读取设置…',
      'settings.section': '清理范围',
      'settings.deps.title': '依赖与构建产物',
      'settings.deps.hint': 'node_modules、.venv、__pycache__、构建缓存等可重新安装的目录和派生文件',
      'settings.software.title': '下载的软件与安装包',
      'settings.software.hint': '任务期间下载的安装包、解压出的软件目录，以及装在工作区或缓存里的软件（如便携程序）',
      'settings.downloads.title': '下载文件',
      'settings.downloads.hint': '任务期间出现在下载目录的新文件（安装包、压缩包等）',
      'settings.caches.title': '工具缓存',
      'settings.caches.hint': 'uv、pip、npm、pnpm、HuggingFace 等目录中本次新增的缓存',
      'settings.temp.title': '临时文件',
      'settings.temp.hint': '任务产生的 .tmp、.pyc、DSH 临时目录与暂存文件',
      'settings.processes.title': '残留进程',
      'settings.processes.hint': '任务期间启动、结束后还在运行、能对上该工作目录的进程',
      'settings.restoreModified.title': '还原被修改的原文件',
      'settings.restoreModified.hint': '把本次任务通过 write/edit/apply_patch 改过的原文件还原到任务前；之后又被你改动的会跳过',
      'settings.programs.title': '卸载新装程序',
      'settings.programs.hint': '任务期间新安装的程序（注册表登记）以及 winget / scoop / choco 安装的包',
      'settings.system.title': '还原系统项',
      'settings.system.hint': '任务期间新增的服务、计划任务、环境变量（快照对比）',
      'settings.extra.title': '更多设置',
      'settings.keepPaths.title': '永远保留的路径',
      'settings.keepPaths.hint': '每行一个路径（目录或文件），支持 * 通配；这些路径下的内容不会被清理',
      'settings.keepPaths.placeholder': '例如 D:\\AI Work\\重要资料\n或 D:\\AI Work\\cache\\.keep*',
      'settings.quarantine.title': '隔离区保留天数',
      'settings.quarantine.hint': '清理掉的文件先移到隔离区，可在清理记录里撤销；超过天数后彻底删除',
      'settings.save': '保存',
      'settings.invalidDays': '请输入 1–3650 的整数',
      'settings.saved': '已保存',
      'settings.saving': '正在保存…',
      'notes.title': '说明',
      'notes.1': '按任务的时间窗口匹配：只删除能对应到这个任务的过程产物，成果文件不会出现在删除清单里。',
      'notes.2': '常见结果文件（如 .docx、.pdf、图片、视频）不会被当作过程产物删除。',
      'notes.3': '清掉的依赖和缓存下次需要时会重新生成，可能需要重新下载。',
      'notes.4': '文件类清理先移到隔离区（可在记录里撤销）；程序卸载、系统项还原不可撤销；外部网络副作用无法回滚。',
      'history.title': '最近清理记录',
      'history.empty': '还没有清理记录。',
      'history.detail': '释放 {freed} · 删除 {deleted} 项 · 结束 {killed} 个进程',
      'row.action.label': '清理任务残留',
      'modal.title': '清理「{title}」的任务残留',
      'modal.untitled': '未命名任务',
      'modal.loading': '正在扫描这个任务留下的文件…',
      'modal.empty': '没有发现可清理的内容。',
      'modal.summary': '将删除 {count} 项文件或目录、结束 {killed} 个进程，预计释放 {freed}。',
      'modal.keepHint': '只清过程产物；成果文件不在删除清单里。',
      'modal.confirm': '确认清理',
      'modal.cancel': '取消',
      'modal.close': '关闭',
      'modal.done': '完成',
      'modal.cleaning': '正在清理…',
      'modal.retry': '重试',
      'modal.result': '已释放 {freed}，删除 {deleted} 项，结束 {killed} 个进程。',
      'modal.running': '这个任务还在运行，等它结束后再清理。',
      'modal.error': '出错了：{message}',
      'modal.disabledHint': '这些类别已在「AI 清理」设置里关闭，不会被清理：',
      'modal.truncated': '仅显示前 {n} 项，共 {total} 项',
      'modal.failures': '有 {count} 项未能处理：',
      'modal.moreFailures': '还有 {count} 项未列出',
      'modal.rescan': '重新扫描',
      'modal.summaryNoProc': '将删除 {count} 项文件或目录，预计释放 {freed}。',
      'modal.resultNoProc': '已释放 {freed}，删除 {deleted} 项。',
      'modal.resultPartial': '部分完成：释放 {freed}，删除 {deleted} 项，结束 {killed} 个进程，但有 {count} 项未处理。',
      'modal.selectedSummary': '已选 {count} 项、{killed} 个进程，预计释放 {freed}。',
      'modal.selectGroup': '全选/取消本组',
      'modal.checkAria': '选中 {name}',
      'modal.undo': '撤销这次清理',
      'modal.undoing': '正在撤销…',
      'modal.undoDone': '已还原 {count} 项。',
      'modal.undoPartial': '已还原 {count} 项，{failed} 项未能还原。',
      'modal.undoFail': '撤销失败：{message}',
      'history.undo': '撤销',
      'history.undone': '已撤销',
      'group.deps': '依赖与构建产物',
      'group.deps.hint': '可重新安装的依赖目录与派生文件',
      'group.software': '下载的软件与安装包',
      'group.software.hint': '任务期间下载或安装到工作区或缓存里的软件与安装包',
      'group.downloads': '下载文件',
      'group.downloads.hint': '任务期间新增的下载文件',
      'group.caches': '工具缓存',
      'group.caches.hint': '可重新生成的工具缓存（本次新增部分）',
      'group.temp': '临时文件',
      'group.temp.hint': '临时文件与 DSH 暂存产物',
      'group.processes': '残留进程',
      'group.processes.hint': '任务启动后仍在运行、匹配到该工作目录的进程',
      'group.modified': '被修改的原文件（可还原）',
      'group.modified.hint': '任务中通过 write/edit/apply_patch 改过的文件；选中后还原为任务前内容',
      'group.programs': '新安装的程序与包',
      'group.programs.hint': '任务期间通过安装程序或包管理器新装的软件；选中后尝试静默卸载',
      'group.system': '新增服务 / 计划任务 / 环境变量',
      'group.system.hint': '任务期间新增的系统项；选中后删除或恢复原值',
      'unit.groupSize': '{size} · {count} 项',
      'unit.processCount': '{count} 个进程',
    }

    const en = {
      'panel.label': 'AI cleanup',
      'page.title': 'AI cleanup',
      'page.subtitle': 'Clean up the dependencies, caches, downloads and background processes a task left behind. Result files stay.',
      'page.loading': 'Loading settings…',
      'settings.section': 'What to clean',
      'settings.deps.title': 'Dependencies and build artifacts',
      'settings.deps.hint': 'Reproducible folders and derived files such as node_modules, .venv, __pycache__, build caches',
      'settings.software.title': 'Downloaded software and installers',
      'settings.software.hint': 'Installers downloaded, software folders extracted, or apps installed into the workspace or cache during the task',
      'settings.downloads.title': 'Downloads',
      'settings.downloads.hint': 'New files (installers, archives) that appeared in your Downloads folder during the task',
      'settings.caches.title': 'Tool caches',
      'settings.caches.hint': 'Cache entries created during the task under uv, pip, npm, pnpm, HuggingFace and similar folders',
      'settings.temp.title': 'Temporary files',
      'settings.temp.hint': '.tmp and .pyc files, DSH temp folders and scratch files created during the task',
      'settings.processes.title': 'Stray processes',
      'settings.processes.hint': 'Processes started during the task and still running, matched to this workspace',
      'settings.restoreModified.title': 'Restore modified files',
      'settings.restoreModified.hint': 'Restore files edited through write/edit/apply_patch to their pre-task content; files changed again by you are skipped',
      'settings.programs.title': 'Uninstall new programs',
      'settings.programs.hint': 'Programs registered during the task, plus packages installed with winget / scoop / choco',
      'settings.system.title': 'Roll back system items',
      'settings.system.hint': 'Services, scheduled tasks and environment variables added during the task (snapshot diff)',
      'settings.extra.title': 'More settings',
      'settings.keepPaths.title': 'Paths to always keep',
      'settings.keepPaths.hint': 'One path per line (file or folder), * wildcard allowed; nothing under these paths is cleaned',
      'settings.keepPaths.placeholder': 'e.g. D:\\AI Work\\important\nor D:\\AI Work\\cache\\.keep*',
      'settings.quarantine.title': 'Quarantine retention (days)',
      'settings.quarantine.hint': 'Removed files go to a quarantine folder and can be restored from the cleanup history; they are purged after this many days',
      'settings.save': 'Save',
      'settings.invalidDays': 'Enter an integer between 1 and 3650',
      'settings.saved': 'Saved',
      'settings.saving': 'Saving…',
      'notes.title': 'Notes',
      'notes.1': 'Matching uses the task time window: only process artifacts attributable to this task are listed. Result files are not on the list.',
      'notes.2': 'Typical result files such as .docx, .pdf, images and videos are never treated as process artifacts.',
      'notes.3': 'Removed dependencies and caches are regenerated when needed, which may require downloading again.',
      'notes.4': 'File cleanups go to quarantine first and can be undone from history; program uninstalls and system rollbacks are not undoable; external network side effects cannot be rolled back.',
      'history.title': 'Recent cleanups',
      'history.empty': 'No cleanup yet.',
      'history.detail': 'Freed {freed} · deleted {deleted} items · ended {killed} processes',
      'row.action.label': 'Clean this task’s leftovers',
      'modal.title': 'Clean up after “{title}”',
      'modal.untitled': 'Untitled task',
      'modal.loading': 'Scanning what this task left behind…',
      'modal.empty': 'Nothing to clean was found.',
      'modal.summary': '{count} files or folders and {killed} processes will be removed, freeing about {freed}.',
      'modal.keepHint': 'Only process artifacts are cleaned; result files are not on the list.',
      'modal.confirm': 'Clean now',
      'modal.cancel': 'Cancel',
      'modal.close': 'Close',
      'modal.done': 'Done',
      'modal.cleaning': 'Cleaning…',
      'modal.retry': 'Retry',
      'modal.result': 'Freed {freed}, deleted {deleted} items, ended {killed} processes.',
      'modal.running': 'This task is still running. Clean it up after it finishes.',
      'modal.error': 'Something went wrong: {message}',
      'modal.disabledHint': 'These categories are off in AI cleanup settings and will not be cleaned:',
      'modal.truncated': 'Showing the first {n} of {total} items',
      'modal.failures': '{count} items could not be handled:',
      'modal.moreFailures': '{count} more not listed',
      'modal.rescan': 'Scan again',
      'modal.summaryNoProc': '{count} files or folders will be removed, freeing about {freed}.',
      'modal.resultNoProc': 'Freed {freed}, deleted {deleted} items.',
      'modal.resultPartial': 'Partly done: freed {freed}, deleted {deleted} items, ended {killed} processes, but {count} items could not be handled.',
      'modal.selectedSummary': '{count} items and {killed} processes selected, about {freed} to free.',
      'modal.selectGroup': 'Select / clear this group',
      'modal.checkAria': 'Select {name}',
      'modal.undo': 'Undo this cleanup',
      'modal.undoing': 'Undoing…',
      'modal.undoDone': 'Restored {count} items.',
      'modal.undoPartial': 'Restored {count} items, {failed} could not be restored.',
      'modal.undoFail': 'Undo failed: {message}',
      'history.undo': 'Undo',
      'history.undone': 'Undone',
      'group.deps': 'Dependencies and build artifacts',
      'group.deps.hint': 'Reproducible dependency folders and derived files',
      'group.software': 'Downloaded software and installers',
      'group.software.hint': 'Software and installers downloaded or installed into the workspace or cache during the task',
      'group.downloads': 'Downloads',
      'group.downloads.hint': 'New files in Downloads during the task',
      'group.caches': 'Tool caches',
      'group.caches.hint': 'Regenerable cache entries created during the task',
      'group.temp': 'Temporary files',
      'group.temp.hint': 'Temporary files and DSH scratch artifacts',
      'group.processes': 'Stray processes',
      'group.processes.hint': 'Processes started by the task and still running in this workspace',
      'group.modified': 'Modified files (restorable)',
      'group.modified.hint': 'Files edited through write/edit/apply_patch; selected files are restored to their pre-task content',
      'group.programs': 'New programs and packages',
      'group.programs.hint': 'Software installed by installers or package managers during the task; selected items are uninstalled silently',
      'group.system': 'New services / tasks / environment variables',
      'group.system.hint': 'System items added during the task; selected items are removed or restored',
      'unit.groupSize': '{size} · {count} items',
      'unit.processCount': '{count} processes',
    }

    // ------------------------------------------------------------- styles

    const CSS = `
.ac-page{height:100%;overflow:auto;box-sizing:border-box;padding:28px 32px 48px;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-primary);font-family:inherit}
.ac-page *{box-sizing:border-box}
.ac-page-inner{max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.ac-h1{margin:0;font-size:22px;font-weight:650;line-height:1.3}
.ac-sub{margin:6px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px}
.ac-muted{color:var(--dsw-alias-label-secondary)}
.ac-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:4px 16px 10px}
.ac-card-title{font-size:13px;font-weight:600;padding:12px 0 8px;margin:0}
.ac-row{display:flex;align-items:center;gap:16px;padding:12px 0}
.ac-row + .ac-row{border-top:1px solid var(--dsw-alias-border-l1)}
.ac-row-main{flex:1;min-width:0}
.ac-row-title{font-size:13px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.ac-row-hint{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:2px}
.ac-errorbar{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);border:1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);color:var(--dsw-alias-state-error-primary);border-radius:10px;padding:8px 12px;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.ac-notes{margin:0 0 8px;padding-left:18px;color:var(--dsw-alias-label-secondary);font-size:12px;display:flex;flex-direction:column;gap:4px}
.ac-save-state{min-height:16px;font-size:12px;color:var(--dsw-alias-label-secondary);padding-bottom:4px}
.ac-switch{position:relative;width:38px;height:22px;border-radius:11px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);cursor:pointer;padding:0;flex:none;transition:background .15s,border-color .15s}
.ac-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary);opacity:.85;transition:transform .15s}
.ac-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.ac-switch[aria-checked="true"]::after{transform:translateX(16px);background:var(--dsw-alias-bg-base);opacity:1}
.ac-switch:disabled{opacity:.6;cursor:default}
.ac-switch:focus-visible,.ac-btn:focus-visible,.ac-row-icon:focus-visible,.ac-modal-x:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ac-row-icon{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary);width:24px;height:24px;margin:-4px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.ac-row-icon:hover{color:var(--dsw-alias-label-primary)}
.ac-overlay{position:fixed;inset:0;z-index:9999;background:var(--dsw-alias-bg-mask-1, rgba(0,0,0,.45));display:flex;align-items:center;justify-content:center;padding:24px}
.ac-modal{width:min(640px,100%);max-height:min(84vh,760px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-overlay));color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:var(--dsw-elevation-prominent, 0 24px 64px rgba(0,0,0,.45));overflow:hidden;font-size:13px;line-height:1.55;font-family:inherit;outline:none}
.ac-modal *{box-sizing:border-box}
.ac-modal-head{display:flex;align-items:flex-start;gap:10px;padding:18px 20px 10px}
.ac-modal-headicon{flex:none;width:28px;height:28px;border-radius:8px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);color:var(--dsw-alias-brand-primary)}
.ac-modal-title{margin:0;font-size:15px;font-weight:600;flex:1;min-width:0;overflow-wrap:anywhere}
.ac-modal-x{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary);width:26px;height:26px;border-radius:6px;cursor:pointer;font-size:14px;line-height:1;flex:none}
.ac-modal-x:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.ac-modal-body{padding:4px 20px 14px;overflow:auto;flex:1;min-height:0}
.ac-modal-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.ac-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 14px;font-size:13px;line-height:1.4;cursor:pointer;font-family:inherit}
.ac-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.ac-btn:disabled{opacity:.5;cursor:default}
.ac-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.ac-btn-danger:hover:not(:disabled){background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent)}
.ac-state{padding:18px 0 20px;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:10px}
.ac-spin{width:14px;height:14px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:ac-spin .8s linear infinite;flex:none}
@keyframes ac-spin{to{transform:rotate(360deg)}}
.ac-summary{margin:2px 0 12px;font-size:13px}
.ac-group{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;margin-bottom:10px;background:var(--dsw-alias-bg-layer-1)}
.ac-group-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.ac-group-name{font-weight:600}
.ac-group-size{color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
.ac-group-hint{color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
.ac-items{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:4px}
.ac-item{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.ac-item-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.ac-item-size{white-space:nowrap;font-variant-numeric:tabular-nums;flex:none}
.ac-item-more{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:6px;overflow-wrap:anywhere}
.ac-notice{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:10px 12px;font-size:12px;margin-bottom:10px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.ac-notice-warn{border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 50%, transparent);color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent)}
.ac-notice-ok{border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 50%, transparent);color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent)}
.ac-fail-list{list-style:none;margin:6px 0 0;padding:0;font-size:12px;color:var(--dsw-alias-label-secondary);display:flex;flex-direction:column;gap:4px}
.ac-fail-list li{overflow-wrap:anywhere}
.ac-history-empty{padding:4px 0 10px;color:var(--dsw-alias-label-secondary);font-size:12px}
.ac-btn-small{padding:2px 10px;font-size:12px}
.ac-row-column{align-items:stretch;flex-direction:column;gap:8px}
.ac-textarea{width:100%;box-sizing:border-box;margin-top:6px;background:var(--dsw-alias-bg-base, transparent);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 8px;font:inherit;font-size:12px;resize:vertical;min-height:60px;outline:none}
.ac-input{box-sizing:border-box;background:var(--dsw-alias-bg-base, transparent);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:4px 8px;font:inherit;font-size:12px;outline:none}
.ac-textarea:focus-visible,.ac-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.ac-check{display:flex;align-items:center;gap:8px;min-width:0;flex:1;cursor:pointer}
.ac-check input{margin:0;flex:none;accent-color:var(--dsw-alias-brand-primary)}
`

    // ------------------------------------------------------------ helpers

    function fmtBytes(n) {
      const v = Number(n) || 0
      if (v < 1024) return `${v} B`
      if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
      if (v < 1024 * 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`
      return `${(v / 1024 / 1024 / 1024).toFixed(2)} GB`
    }

    function fmtTime(ts) {
      try {
        return new Date(ts).toLocaleString(undefined, { hour12: false })
      } catch {
        return ''
      }
    }

    function friendlyError(error) {
      if (!error) return '请求失败'
      if (error.name === 'TimeoutError' || error.name === 'AbortError') return '请求超时，请重试'
      if (error instanceof TypeError) return '无法连接到 DSH，请确认应用仍在运行'
      return error.message || String(error)
    }

    async function api(payload, timeoutMs = 120000) {
      const carrier = globalThis.__DSH_TRANSPORT__ && typeof globalThis.__DSH_TRANSPORT__.fetch === 'function'
        ? globalThis.__DSH_TRANSPORT__.fetch.bind(globalThis.__DSH_TRANSPORT__)
        : fetch
      let res
      try {
        res = await carrier(API_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (e) {
        throw new Error(friendlyError(e))
      }
      let data = null
      try {
        data = await res.json()
      } catch {}
      if (!res.ok) {
        const err = data && data.error
        throw new Error((err && err.message) || `HTTP ${res.status}`)
      }
      if (!data || data.ok !== true) {
        const err = data && data.error
        throw new Error((err && err.message) || '请求失败')
      }
      return data.value
    }

    // -------------------------------------------------------------- icons

    function CleanIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      const style = Object.assign({ display: 'block', flex: 'none' }, (props && props.style) || null)
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': 'true', style },
        h(
          'g',
          { fill: 'none', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M2.3 4.2h11.4' }),
          h('path', { d: 'M5.9 4.2V2.9h4.2v1.3' }),
          h('path', { d: 'M4 4.2l.7 8.6h6.6L12 4.2' }),
          h('path', { d: 'M6.5 6.8v3.8M9.5 6.8v3.8' }),
        ),
      )
    }

    function makePanelIcon() {
      return function PanelIcon(props) {
        const size = props && typeof props.size === 'number' ? props.size : 16
        return h(CleanIcon, { size })
      }
    }

    // ------------------------------------------------------------ settings

    const GROUP_DEFS = [
      ['deps', 'cleanDeps', 'group.deps', 'group.deps.hint'],
      ['software', 'cleanSoftware', 'group.software', 'group.software.hint'],
      ['downloads', 'cleanDownloads', 'group.downloads', 'group.downloads.hint'],
      ['caches', 'cleanCaches', 'group.caches', 'group.caches.hint'],
      ['temp', 'cleanTemp', 'group.temp', 'group.temp.hint'],
      ['processes', 'cleanProcesses', 'group.processes', 'group.processes.hint'],
      ['modified', 'restoreModified', 'group.modified', 'group.modified.hint'],
      ['programs', 'cleanPrograms', 'group.programs', 'group.programs.hint'],
      ['system', 'cleanSystem', 'group.system', 'group.system.hint'],
    ]

    const SETTING_DEFS = [
      ['cleanDeps', 'settings.deps.title', 'settings.deps.hint'],
      ['cleanSoftware', 'settings.software.title', 'settings.software.hint'],
      ['cleanDownloads', 'settings.downloads.title', 'settings.downloads.hint'],
      ['cleanCaches', 'settings.caches.title', 'settings.caches.hint'],
      ['cleanTemp', 'settings.temp.title', 'settings.temp.hint'],
      ['cleanProcesses', 'settings.processes.title', 'settings.processes.hint'],
      ['restoreModified', 'settings.restoreModified.title', 'settings.restoreModified.hint'],
      ['cleanPrograms', 'settings.programs.title', 'settings.programs.hint'],
      ['cleanSystem', 'settings.system.title', 'settings.system.hint'],
    ]

    const MODAL_GROUP_ORDER = ['software', 'deps', 'downloads', 'caches', 'temp', 'processes', 'modified', 'programs', 'system']

    function collectAllIds(preview) {
      const ids = []
      if (!preview || !preview.groups) return ids
      for (const k of MODAL_GROUP_ORDER) {
        const g = preview.groups[k]
        if (g && Array.isArray(g.items)) for (const it of g.items) if (it && it.id) ids.push(it.id)
      }
      return ids
    }

    function makePage(fallbackT) {
      return function CleanupPage(props) {
        const t = props && typeof props.t === 'function' ? props.t : fallbackT
        const [settings, setSettings] = useState(null)
        const [history, setHistory] = useState([])
        const [error, setError] = useState('')
        const [loading, setLoading] = useState(true)
        const [savingKey, setSavingKey] = useState(null)
        const [savedAt, setSavedAt] = useState(0)
        const [keepText, setKeepText] = useState('')
        const [daysText, setDaysText] = useState('7')
        const [savingExtra, setSavingExtra] = useState(false)

        useEffect(() => {
          let alive = true
          Promise.all([api({ op: 'settings.get' }), api({ op: 'history.list' })])
            .then(([s, hist]) => {
              if (!alive) return
              setSettings(s)
              setHistory(Array.isArray(hist && hist.items) ? hist.items : [])
              setKeepText(Array.isArray(s && s.keepPaths) ? s.keepPaths.join('\n') : '')
              setDaysText(String((s && s.quarantineKeepDays) || 7))
            })
            .catch((e) => {
              if (alive) setError(e && e.message ? e.message : String(e))
            })
            .finally(() => {
              if (alive) setLoading(false)
            })
          return () => {
            alive = false
          }
        }, [])

        useEffect(() => {
          const refreshHistory = () => {
            api({ op: 'history.list' })
              .then((hist) => setHistory(Array.isArray(hist && hist.items) ? hist.items : []))
              .catch(() => {})
          }
          window.addEventListener('ai-cleanup:cleaned', refreshHistory)
          window.addEventListener('focus', refreshHistory)
          return () => {
            window.removeEventListener('ai-cleanup:cleaned', refreshHistory)
            window.removeEventListener('focus', refreshHistory)
          }
        }, [])

        const toggle = useCallback(
          (key) => {
            if (!settings || savingKey) return
            const nextVal = !settings[key]
            setSavingKey(key)
            setError('')
            setSettings((prev) => (prev ? { ...prev, [key]: nextVal } : prev))
            api({ op: 'settings.save', settings: { [key]: nextVal } })
              .then((saved) => {
                setSettings(saved)
                setSavedAt(Date.now())
                window.setTimeout(() => setSavedAt(0), 2000)
              })
              .catch((e) => {
                setError(e && e.message ? e.message : String(e))
                setSettings((prev) => (prev ? { ...prev, [key]: !nextVal } : prev))
              })
              .finally(() => setSavingKey(null))
          },
          [settings, savingKey],
        )

        const saveExtra = useCallback(() => {
          if (savingExtra) return
          const days = Number(daysText)
          if (!Number.isFinite(days) || days < 1 || days > 3650) {
            setError(t('settings.invalidDays'))
            return
          }
          setSavingExtra(true)
          setError('')
          const keepPaths = String(keepText || '')
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
          api({ op: 'settings.save', settings: { keepPaths, quarantineKeepDays: Math.round(days) } })
            .then((saved) => {
              setSettings(saved)
              setSavedAt(Date.now())
              window.setTimeout(() => setSavedAt(0), 2000)
            })
            .catch((e) => setError(e && e.message ? e.message : String(e)))
            .finally(() => setSavingExtra(false))
        }, [savingExtra, daysText, keepText, t])

        const undoHistory = useCallback(
          (id) => {
            if (savingExtra) return
            setSavingExtra(true)
            setError('')
            api({ op: 'undo', id })
              .then(() => api({ op: 'history.list' }))
              .then((hist) => {
                setHistory(Array.isArray(hist && hist.items) ? hist.items : [])
              })
              .catch((e) => setError(e && e.message ? e.message : String(e)))
              .finally(() => setSavingExtra(false))
          },
          [savingExtra],
        )

        const inner = []
        inner.push(
          h(
            'header',
            { key: 'head' },
            h('h1', { className: 'ac-h1' }, t('page.title')),
            h('p', { className: 'ac-sub' }, t('page.subtitle')),
          ),
        )
        if (error) inner.push(h('div', { key: 'err', className: 'ac-errorbar', role: 'alert' }, error))
        if (loading) {
          inner.push(h('div', { key: 'loading', className: 'ac-state' }, h('span', { className: 'ac-spin' }), t('page.loading')))
        } else if (settings) {
          inner.push(
            h(
              'section',
              { key: 'scope', className: 'ac-card' },
              h('div', { className: 'ac-card-title' }, t('settings.section')),
              SETTING_DEFS.map(([key, titleKey, hintKey]) =>
                h(
                  'div',
                  { key, className: 'ac-row' },
                  h(
                    'div',
                    { className: 'ac-row-main' },
                    h('div', { className: 'ac-row-title' }, t(titleKey)),
                    h('div', { className: 'ac-row-hint' }, t(hintKey)),
                  ),
                  h('button', {
                    type: 'button',
                    role: 'switch',
                    'aria-checked': settings[key] ? 'true' : 'false',
                    'aria-label': t(titleKey),
                    className: 'ac-switch',
                    disabled: savingKey !== null,
                    onClick: () => toggle(key),
                  }),
                ),
              ),
              h('div', { className: 'ac-save-state' }, savingKey ? t('settings.saving') : savedAt ? t('settings.saved') : ''),
            ),
          )
          inner.push(
            h(
              'section',
              { key: 'notes', className: 'ac-card' },
              h('div', { className: 'ac-card-title' }, t('notes.title')),
              h(
                'ul',
                { className: 'ac-notes' },
                ['notes.1', 'notes.2', 'notes.3', 'notes.4'].map((k) => h('li', { key: k }, t(k))),
              ),
            ),
          )
          inner.push(
            h(
              'section',
              { key: 'extra', className: 'ac-card' },
              h('div', { className: 'ac-card-title' }, t('settings.extra.title')),
              h(
                'div',
                { className: 'ac-row ac-row-column' },
                h(
                  'div',
                  { className: 'ac-row-main' },
                  h('div', { className: 'ac-row-title' }, t('settings.keepPaths.title')),
                  h('div', { className: 'ac-row-hint' }, t('settings.keepPaths.hint')),
                  h('textarea', {
                    className: 'ac-textarea',
                    rows: 3,
                    value: keepText,
                    placeholder: t('settings.keepPaths.placeholder'),
                    'aria-label': t('settings.keepPaths.title'),
                    onChange: (e) => setKeepText(e.target.value),
                  }),
                ),
              ),
              h(
                'div',
                { className: 'ac-row' },
                h(
                  'div',
                  { className: 'ac-row-main' },
                  h('div', { className: 'ac-row-title' }, t('settings.quarantine.title')),
                  h('div', { className: 'ac-row-hint' }, t('settings.quarantine.hint')),
                ),
                h('input', {
                  className: 'ac-input',
                  type: 'number',
                  min: 1,
                  max: 3650,
                  value: daysText,
                  'aria-label': t('settings.quarantine.title'),
                  style: { width: '92px' },
                  onChange: (e) => setDaysText(e.target.value),
                }),
                h(
                  'button',
                  { type: 'button', className: 'ac-btn', disabled: savingExtra, onClick: saveExtra },
                  t('settings.save'),
                ),
              ),
            ),
          )
          inner.push(
            h(
              'section',
              { key: 'history', className: 'ac-card' },
              h('div', { className: 'ac-card-title' }, t('history.title')),
              history.length === 0
                ? h('div', { className: 'ac-history-empty' }, t('history.empty'))
                : history.map((rec) =>
                    h(
                      'div',
                      { key: rec.id || String(rec.time), className: 'ac-row' },
                      h(
                        'div',
                        { className: 'ac-row-main' },
                        h('div', { className: 'ac-row-title' }, `${rec.title || rec.sessionId || ''} · ${fmtTime(rec.time)}`),
                        h(
                          'div',
                          { className: 'ac-row-hint' },
                          t('history.detail', {
                            freed: fmtBytes(rec.freedBytes),
                            deleted: rec.deleted || 0,
                            killed: rec.killed || 0,
                          }),
                        ),
                      ),
                      rec.undoable && !rec.undone
                        ? h(
                            'button',
                            { type: 'button', className: 'ac-btn ac-btn-small', disabled: savingExtra, onClick: () => undoHistory(rec.id) },
                            t('history.undo'),
                          )
                        : rec.undone
                          ? h('span', { className: 'ac-row-hint' }, t('history.undone'))
                          : null,
                    ),
                  ),
            ),
          )
        }
        return h('div', { className: 'ac-page' }, h('div', { className: 'ac-page-inner' }, inner))
      }
    }

    // --------------------------------------------------------------- modal

    function CleanupModal(props) {
      const { t, sessionId, displayTitle, onClose } = props
      const [phase, setPhase] = useState('loading')
      const [preview, setPreview] = useState(null)
      const [result, setResult] = useState(null)
      const [error, setError] = useState('')
      const boxRef = useRef(null)
      const busyRef = useRef(false)
      const busy = phase === 'cleaning'
      const [selected, setSelected] = useState(new Set())
      const [undoBusy, setUndoBusy] = useState(false)
      const [undoInfo, setUndoInfo] = useState('')
      const generatedId = React.useId ? React.useId() : ''
      const titleId = `ac-modal-title${generatedId}`

      const load = useCallback(() => {
        setPhase('loading')
        setError('')
        api({ op: 'preview', sessionId })
          .then((data) => {
            setPreview(data)
            setSelected(new Set(collectAllIds(data)))
            setUndoInfo('')
            setPhase('ready')
          })
          .catch((e) => {
            setError(e && e.message ? e.message : String(e))
            setPhase('error')
          })
      }, [sessionId])

      useEffect(() => {
        load()
      }, [load])

      useEffect(() => {
        const prevActive = document.activeElement
        return () => {
          try {
            if (prevActive && typeof prevActive.focus === 'function') prevActive.focus()
          } catch {}
        }
      }, [])

      useEffect(() => {
        const onKey = (ev) => {
          if (ev.key === 'Escape' && !busy) {
            ev.stopPropagation()
            onClose()
          }
          if (ev.key === 'Tab') {
            const root = boxRef.current
            if (!root) return
            const focusables = Array.from(
              root.querySelectorAll(
                'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
              ),
            ).filter((el) => el.offsetParent !== null || el === document.activeElement)
            if (focusables.length === 0) {
              ev.preventDefault()
              return
            }
            const first = focusables[0]
            const last = focusables[focusables.length - 1]
            const active = document.activeElement
            if (ev.shiftKey) {
              if (active === first || active === root || !root.contains(active)) {
                ev.preventDefault()
                last.focus()
              }
            } else if (active === last) {
              ev.preventDefault()
              first.focus()
            }
          }
        }
        window.addEventListener('keydown', onKey, true)
        const prev = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
          window.removeEventListener('keydown', onKey, true)
          document.body.style.overflow = prev
        }
      }, [busy, onClose])

      useEffect(() => {
        const root = boxRef.current
        if (root && !root.contains(document.activeElement)) {
          try {
            root.focus()
          } catch {}
        }
      }, [phase])

      const toggleId = useCallback((id) => {
        setSelected((prev) => {
          const n = new Set(prev)
          if (n.has(id)) n.delete(id)
          else n.add(id)
          return n
        })
      }, [])

      const toggleGroup = useCallback((ids) => {
        setSelected((prev) => {
          const n = new Set(prev)
          const allSel = ids.length > 0 && ids.every((id) => n.has(id))
          for (const id of ids) {
            if (allSel) n.delete(id)
            else n.add(id)
          }
          return n
        })
      }, [])

      const confirm = useCallback(() => {
        if (busy || busyRef.current || !preview || preview.running || selected.size === 0) return
        busyRef.current = true
        setPhase('cleaning')
        setError('')
        api({ op: 'clean', sessionId, confirm: true, selection: Array.from(selected) }, 300000)
          .then((res) => {
            setResult(res)
            setPhase('done')
            try {
              window.dispatchEvent(new Event('ai-cleanup:cleaned'))
            } catch {}
          })
          .catch((e) => {
            setError(e && e.message ? e.message : String(e))
            setPhase('ready')
          })
          .finally(() => {
            busyRef.current = false
          })
      }, [busy, preview, sessionId, selected])

      const undoLast = useCallback(() => {
        if (undoBusy || !result || !result.id || !result.undoable) return
        setUndoBusy(true)
        setUndoInfo('')
        api({ op: 'undo', id: result.id }, 120000)
          .then((r) => {
            const failed = r && Array.isArray(r.failures) ? r.failures.length : 0
            setUndoInfo(
              failed
                ? t('modal.undoPartial', { count: (r && r.restored) || 0, failed })
                : t('modal.undoDone', { count: (r && r.restored) || 0 }),
            )
            try {
              window.dispatchEvent(new Event('ai-cleanup:cleaned'))
            } catch {}
          })
          .catch((e) => setUndoInfo(t('modal.undoFail', { message: e && e.message ? e.message : String(e) })))
          .finally(() => setUndoBusy(false))
      }, [undoBusy, result, t])

      const groups = preview && preview.groups ? preview.groups : null
      const totalFiles = preview ? preview.totalCount : 0
      const procCount = groups && groups.processes ? groups.processes.count : 0
      const hasWork = totalFiles > 0 || procCount > 0
      const titleText = t('modal.title', {
        title: displayTitle || (preview && preview.title) || t('modal.untitled'),
      })
      const disabledNames = []
      if (preview && preview.settings) {
        for (const [, settingKey, nameKey] of GROUP_DEFS) {
          if (!preview.settings[settingKey]) disabledNames.push(t(nameKey))
        }
      }
      let selBytes = 0
      let selFiles = 0
      let selProc = 0
      let selOther = 0
      if (groups) {
        for (const k of ['software', 'deps', 'downloads', 'caches', 'temp']) {
          const g = groups[k]
          if (!g) continue
          for (const it of g.items || [])
            if (selected.has(it.id)) {
              selFiles += 1
              selBytes += Number(it.size) || 0
            }
        }
        const pg = groups.processes
        if (pg) for (const it of pg.items || []) if (selected.has(it.id)) selProc += 1
        for (const k of ['modified', 'programs', 'system']) {
          const g = groups[k]
          if (!g) continue
          for (const it of g.items || []) if (selected.has(it.id)) selOther += 1
        }
      }
      const selectedCount = selFiles + selOther
      const selectionEmpty = selectedCount === 0 && selProc === 0

      const groupEls = []
      if (groups) {
        for (const [key, , nameKey, hintKey] of GROUP_DEFS) {
          const g = groups[key]
          if (!g || !g.count) continue
          const ids = (g.items || []).map((it) => it.id).filter(Boolean)
          const allSel = ids.length > 0 && ids.every((id) => selected.has(id))
          const isProc = key === 'processes'
          groupEls.push(
            h(
              'section',
              { key, className: 'ac-group' },
              h(
                'div',
                { className: 'ac-group-head' },
                h(
                  'label',
                  { className: 'ac-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: allSel,
                    onChange: () => toggleGroup(ids),
                    'aria-label': t('modal.selectGroup'),
                    title: t('modal.selectGroup'),
                  }),
                  h('span', { className: 'ac-group-name' }, t(nameKey)),
                ),
                h(
                  'div',
                  { className: 'ac-group-size' },
                  isProc ? t('unit.processCount', { count: g.count }) : t('unit.groupSize', { size: fmtBytes(g.bytes), count: g.count }),
                ),
              ),
              h('div', { className: 'ac-group-hint' }, t(hintKey)),
              g.note ? h('div', { className: 'ac-group-hint' }, g.note) : null,
              h(
                'ul',
                { className: 'ac-items' },
                (g.items || []).map((it, idx) => {
                  const label = isProc ? `${it.name} (PID ${it.pid}) · ${it.cmd || it.exe || ''}` : it.display || it.path || it.name || ''
                  const sz = !isProc && Number(it.size) > 0 ? fmtBytes(it.size) : ''
                  return h(
                    'li',
                    { key: it.id || `${key}-${idx}`, className: 'ac-item' },
                    h(
                      'label',
                      { className: 'ac-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: selected.has(it.id),
                        onChange: () => toggleId(it.id),
                        'aria-label': t('modal.checkAria', { name: label }),
                      }),
                      h('span', { className: 'ac-item-name', title: it.path || label }, label),
                    ),
                    sz ? h('span', { className: 'ac-item-size' }, sz) : null,
                  )
                }),
              ),
              g.truncated
                ? h('div', { className: 'ac-item-more' }, t('modal.truncated', { n: (g.items || []).length, total: g.total || g.count }))
                : null,
            ),
          )
        }
      }

      let body
      if (phase === 'loading') {
        body = h('div', { className: 'ac-state' }, h('span', { className: 'ac-spin' }), t('modal.loading'))
      } else if (phase === 'error') {
        body = h(
          'div',
          null,
          h('div', { className: 'ac-errorbar', role: 'alert' }, t('modal.error', { message: error })),
          h(
            'div',
            { style: { marginTop: '12px' } },
            h('button', { type: 'button', className: 'ac-btn', onClick: load }, t('modal.retry')),
          ),
        )
      } else if (phase === 'done') {
        const res = result || {}
        const fails = Array.isArray(res.failures) ? res.failures : []
        const killed = res.killed || 0
        const partial = fails.length > 0
        body = h(
          'div',
          null,
          h(
            'div',
            { className: partial ? 'ac-notice ac-notice-warn' : 'ac-notice ac-notice-ok' },
            partial
              ? t('modal.resultPartial', { freed: fmtBytes(res.freedBytes), deleted: res.deleted || 0, killed, count: fails.length })
              : killed > 0
                ? t('modal.result', { freed: fmtBytes(res.freedBytes), deleted: res.deleted || 0, killed })
                : t('modal.resultNoProc', { freed: fmtBytes(res.freedBytes), deleted: res.deleted || 0 }),
          ),
          fails.length
            ? h(
                'div',
                { className: 'ac-group' },
                h('div', { className: 'ac-group-name' }, t('modal.failures', { count: fails.length })),
                h(
                  'ul',
                  { className: 'ac-fail-list' },
                  fails.slice(0, 8).map((f, i) => h('li', { key: i }, `${f.path}：${f.error}`)),
                ),
                fails.length > 8
                  ? h('div', { className: 'ac-item-more' }, t('modal.moreFailures', { count: fails.length - 8 }))
                  : null,
              )
            : null,
          result && result.undoable && !undoInfo
            ? h(
                'div',
                { style: { marginTop: '10px' } },
                h(
                  'button',
                  { type: 'button', className: 'ac-btn', disabled: undoBusy, onClick: undoLast },
                  undoBusy ? t('modal.undoing') : t('modal.undo'),
                ),
              )
            : null,
          undoInfo ? h('div', { className: 'ac-notice', style: { marginTop: '10px' } }, undoInfo) : null,
        )
      } else {
        body = h(
          'div',
          null,
          error
            ? h('div', { className: 'ac-errorbar', role: 'alert', style: { marginBottom: '10px' } }, t('modal.error', { message: error }))
            : null,
          preview && preview.running
            ? h(
                'div',
                { className: 'ac-notice ac-notice-warn' },
                h('div', null, t('modal.running')),
                h(
                  'div',
                  { style: { marginTop: '8px' } },
                  h('button', { type: 'button', className: 'ac-btn', onClick: load }, t('modal.rescan')),
                ),
              )
            : null,
          !preview
            ? null
            : hasWork
              ? h(
                  'div',
                  null,
                  h(
                    'div',
                    { className: 'ac-summary' },
                    t('modal.selectedSummary', { count: selectedCount, killed: selProc, freed: fmtBytes(selBytes) }),
                  ),
                  h('div', { className: 'ac-muted', style: { fontSize: '12px', marginBottom: '10px' } }, t('modal.keepHint')),
                  disabledNames.length
                    ? h('div', { className: 'ac-notice' }, `${t('modal.disabledHint')} ${disabledNames.join(' / ')}`)
                    : null,
                  groupEls,
                  (preview.notes || []).map((n, i) => h('div', { key: `note-${i}`, className: 'ac-item-more' }, n)),
                )
              : h(
                  'div',
                  null,
                  h('div', { className: 'ac-notice' }, t('modal.empty')),
                  disabledNames.length
                    ? h('div', { className: 'ac-notice' }, `${t('modal.disabledHint')} ${disabledNames.join(' / ')}`)
                    : null,
                  (preview.notes || []).map((n, i) => h('div', { key: `note-${i}`, className: 'ac-item-more' }, n)),
                ),
        )
      }

      let footer
      if (phase === 'done') {
        footer = h('button', { type: 'button', className: 'ac-btn', onClick: onClose }, t('modal.done'))
      } else if (phase === 'ready' && preview && !hasWork) {
        footer = h('button', { type: 'button', className: 'ac-btn', onClick: onClose }, t('modal.close'))
      } else {
        const canConfirm = phase === 'ready' && preview && !preview.running && !selectionEmpty && !busy
        footer = h(
          React.Fragment,
          null,
          h('button', { type: 'button', className: 'ac-btn', disabled: busy, onClick: onClose }, t('modal.cancel')),
          h(
            'button',
            { type: 'button', className: 'ac-btn ac-btn-danger', disabled: !canConfirm, onClick: confirm },
            busy ? t('modal.cleaning') : t('modal.confirm'),
          ),
        )
      }

      return h(
        'div',
        {
          className: 'ac-overlay',
          onMouseDown: (ev) => {
            if (ev.target === ev.currentTarget && !busy) onClose()
          },
        },
        h(
          'div',
          {
            className: 'ac-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': titleId,
            'data-shortcut-modal': 'true',
            tabIndex: -1,
            ref: boxRef,
          },
          h(
            'div',
            { className: 'ac-modal-head' },
            h('div', { className: 'ac-modal-headicon' }, h(CleanIcon, { size: 16 })),
            h('h2', { className: 'ac-modal-title', id: titleId }, titleText),
            h(
              'button',
              {
                type: 'button',
                className: 'ac-modal-x',
                'aria-label': t('modal.close'),
                title: t('modal.close'),
                disabled: busy,
                onClick: onClose,
              },
              '✕',
            ),
          ),
          h('div', { className: 'ac-modal-body' }, body),
          h('div', { className: 'ac-modal-foot' }, footer),
        ),
      )
    }

    // ------------------------------------------------------------ row action

    function makeRowAction(fallbackT) {
      return function RowAction(props) {
        const t = props && typeof props.t === 'function' ? props.t : fallbackT
        const sessionId = props && props.sessionId
        const displayTitle = props && props.displayTitle ? props.displayTitle : ''
        const [open, setOpen] = useState(false)
        const close = useCallback(() => setOpen(false), [])
        if (!sessionId) return null
        const btn = h(
          'button',
          {
            type: 'button',
            className: 'ac-row-icon',
            title: t('row.action.label'),
            'aria-label': t('row.action.label'),
            'aria-haspopup': 'dialog',
            onClick: (ev) => {
              ev.stopPropagation()
              ev.preventDefault()
              setOpen(true)
            },
          },
          h(CleanIcon, { size: 14 }),
        )
        if (!open) return btn
        return h(
          React.Fragment,
          null,
          btn,
          ReactDOM.createPortal(
            h(CleanupModal, { t, sessionId, displayTitle, onClose: close }),
            document.body,
          ),
        )
      }
    }

    // ---------------------------------------------------------------- apply

    function makeOverlay(fallbackT) {
      return function CleanupOverlay(props) {
        const t = props && typeof props.t === 'function' ? props.t : fallbackT
        const [request, setRequest] = useState(null)
        useEffect(() => {
          const onOpen = (ev) => {
            const detail = ev && ev.detail
            if (detail && typeof detail.sessionId === 'string') {
              setRequest({ sessionId: detail.sessionId, displayTitle: detail.displayTitle || '' })
            }
          }
          window.addEventListener('ai-cleanup:open', onOpen)
          return () => window.removeEventListener('ai-cleanup:open', onOpen)
        }, [])
        if (!request) return null
        return ReactDOM.createPortal(
          h(CleanupModal, {
            t,
            sessionId: request.sessionId,
            displayTitle: request.displayTitle,
            onClose: () => setRequest(null),
          }),
          document.body,
        )
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ai-cleanup locale')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.plugin = 'dsh-ai-cleanup'
          style.textContent = CSS
          document.head.appendChild(style)
          return () => {
            style.remove()
          }
        }, 'ai-cleanup styles')

        const Page = makePage(t)
        const PanelIcon = makePanelIcon()
        const RowAction = makeRowAction(t)
        const Overlay = makeOverlay(t)
        const passT = () => ({ t })

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 45,
              label: () => t('panel.label'),
              locale: NS,
              inject: passT,
            },
            PanelIcon,
          ),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: passT }, Page),
        )
        ctx.slots.inject('sidebar.workspaces.session.row.action', () =>
          ctx.slots.register(
            {
              name: 'sidebar.workspaces.session.row.action',
              id: 'ai-cleanup',
              order: 250,
              label: () => t('row.action.label'),
              locale: NS,
              inject: passT,
            },
            RowAction,
          ),
        )
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'ai-cleanup-session-modal', locale: NS, inject: passT },
            Overlay,
          ),
        )
        ctx.slots.inject('contextMenu.icon', () =>
          ctx.slots.register(
            { name: 'contextMenu.icon', key: 'ai-cleanup.trash' },
            (props) => h(CleanIcon, { size: (props && props.size) || 14 }),
          ),
        )
        ctx.inject(['contextMenus'], (scope) => {
          const menus = scope.contextMenus
          if (!menus || typeof menus.register !== 'function') return
          scope.effect(
            () =>
              menus.register({
                id: 'session.ai-cleanup',
                target: 'session',
                order: 700,
                observe: () => [ctx.locale],
                resolve: (target) => [
                  {
                    id: 'clean',
                    label: t('row.action.label'),
                    icon: { key: 'ai-cleanup.trash' },
                    run: () => {
                      if (!target || typeof target.sessionId !== 'string') return
                      try {
                        window.dispatchEvent(
                          new CustomEvent('ai-cleanup:open', {
                            detail: { sessionId: target.sessionId, displayTitle: target.displayTitle || '' },
                          }),
                        )
                      } catch {}
                    },
                  },
                ],
              }),
            'ai-cleanup session menu',
          )
        })
      },
    }
  },
})
