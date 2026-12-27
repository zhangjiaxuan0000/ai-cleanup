/**
 * dsh-ai-cleanup — Host half / core engine (v0.2).
 *
 * Retrospective session-log scanning (works for old sessions) plus per-turn
 * transaction recording (manifest diff, environment snapshot diff, pre-images
 * of files edited by write/edit/apply_patch) for sessions recorded from now on.
 * Everything user-visible that gets removed is first moved to a quarantine
 * folder so it can be restored.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'

export const name = 'ai-cleanup'

const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const DATA_DIR = path.join(HOME, 'ai-cleanup')
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')
const HISTORY_FILE = path.join(DATA_DIR, 'history.json')
const TX_DIR = path.join(DATA_DIR, 'transactions')
const BLOB_DIR = path.join(DATA_DIR, 'blobs')
const QUARANTINE_DIR = path.join(DATA_DIR, 'quarantine')
const IS_WIN = process.platform === 'win32'
const MARGIN_MS = 2000
const CLIENT_ITEM_LIMIT = 200
const HISTORY_KEEP = 200
const PREIMAGE_MAX_BYTES = 32 * 1024 * 1024

const DEFAULT_SETTINGS = {
  cleanDeps: true,
  cleanSoftware: true,
  cleanDownloads: true,
  cleanCaches: true,
  cleanTemp: true,
  cleanProcesses: true,
  restoreModified: true,
  cleanPrograms: true,
  cleanSystem: true,
  keepPaths: [],
  quarantineKeepDays: 7,
}

const JUNK_DIR_NAMES = new Set([
  'node_modules', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.ruff_cache', '.next', '.nuxt', '.turbo', '.parcel-cache', '.cache', '.gradle',
  '.tox', '.eggs', '.hypothesis', '.ipynb_checkpoints', '.angular', '.svelte-kit',
  '.vite', '.pnpm-store', '.docusaurus', '.astro', '.react-router', '.yarn',
])
const BUILD_DIR_NAMES = new Set(['build', 'dist', 'target', 'coverage'])
const PROJECT_MARKERS = [
  'package.json', 'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt',
  'Cargo.toml', 'go.mod', 'composer.json', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'mix.exs', 'Gemfile',
]
const SYSTEM_PROC_NAMES = new Set([
  'explorer.exe', 'svchost.exe', 'wininit.exe', 'csrss.exe', 'services.exe',
  'lsass.exe', 'winlogon.exe', 'smss.exe', 'dwm.exe', 'spoolsv.exe',
  'taskhostw.exe', 'sihost.exe', 'conhost.exe', 'fontdrvhost.exe', 'ctfmon.exe',
  'searchindexer.exe', 'startmenuexperiencehost.exe', 'shellexperiencehost.exe',
  'runtimebroker.exe', 'registry', 'memcompression', 'system', 'idle',
])
const SOFTWARE_FILE_EXTS = new Set(['.exe', '.msi', '.msix', '.zip', '.7z', '.rar', '.apk', '.iso', '.tgz'])

// ------------------------------------------------------------------ utils

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}

function clampInt(v, lo, hi, fallback) {
  if (!Number.isFinite(v)) return fallback
  return Math.min(hi, Math.max(lo, Math.round(v)))
}

function readSettings() {
  const raw = readJsonFile(SETTINGS_FILE, null)
  const out = { ...DEFAULT_SETTINGS, keepPaths: [] }
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof DEFAULT_SETTINGS[k] === 'boolean' && typeof raw[k] === 'boolean') out[k] = raw[k]
    }
    if (Array.isArray(raw.keepPaths)) out.keepPaths = raw.keepPaths.filter((x) => typeof x === 'string').slice(0, 200)
    out.quarantineKeepDays = clampInt(raw.quarantineKeepDays, 1, 3650, DEFAULT_SETTINGS.quarantineKeepDays)
  }
  return out
}

function saveSettings(patch) {
  const next = { ...readSettings(), keepPaths: [...readSettings().keepPaths] }
  if (patch && typeof patch === 'object') {
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof DEFAULT_SETTINGS[k] === 'boolean' && typeof patch[k] === 'boolean') next[k] = patch[k]
    }
    if (Array.isArray(patch.keepPaths)) {
      next.keepPaths = patch.keepPaths.filter((x) => typeof x === 'string').map((s) => s.trim()).filter(Boolean).slice(0, 200)
    }
    if (patch.quarantineKeepDays !== undefined) {
      next.quarantineKeepDays = clampInt(Number(patch.quarantineKeepDays), 1, 3650, next.quarantineKeepDays)
    }
  }
  writeJsonFile(SETTINGS_FILE, next)
  return next
}

function readHistory() {
  const raw = readJsonFile(HISTORY_FILE, [])
  return Array.isArray(raw) ? raw : []
}

function writeHistory(list) {
  writeJsonFile(HISTORY_FILE, Array.isArray(list) ? list.slice(0, HISTORY_KEEP) : [])
}

function pushHistory(entry) {
  const list = readHistory()
  list.unshift(entry)
  writeHistory(list)
}

function mergeIntervals(list) {
  const sorted = list.filter((x) => Array.isArray(x) && x.length === 2 && x[1] >= x[0]).sort((a, b) => a[0] - b[0])
  const out = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

function inIntervals(t, intervals) {
  for (let i = 0; i < intervals.length; i++) {
    if (t >= intervals[i][0] && t <= intervals[i][1]) return true
  }
  return false
}

function isWithin(root, p) {
  if (!root || !p) return false
  const rel = path.relative(root, p)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function relDisplay(cwd, p) {
  if (!cwd) return p
  const rel = path.relative(cwd, p)
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel
  return p
}

function execFileP(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message || '').trim().slice(0, 300) || 'exec failed'))
      else resolve(String(stdout || ''))
    })
  })
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function hashOfFile(p) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
  } catch {
    return null
  }
}

function fileSizeOrZero(p) {
  try {
    return fs.lstatSync(p).size || 0
  } catch {
    return 0
  }
}

function isKeptPath(p) {
  const s = readSettings()
  const lp = String(p || '').toLowerCase()
  if (!lp) return false
  for (const raw of s.keepPaths || []) {
    const k = String(raw || '').trim()
    if (!k) continue
    const norm = path.resolve(k)
    if (lp === norm.toLowerCase() || isWithin(norm, p)) return true
    if (k.includes('*')) {
      try {
        const re = new RegExp('^' + k.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i')
        if (re.test(p)) return true
      } catch {}
    }
  }
  return false
}

// ------------------------------------------------------------ session log

const SESSION_FILES = ['session.v4.jsonl.zstd', 'session.v4.jsonl', 'session.jsonl.zstd', 'session.jsonl']

function pickSessionFile(dir) {
  for (const f of SESSION_FILES) {
    const p = path.join(dir, f)
    try {
      if (fs.statSync(p).isFile()) return p
    } catch {}
  }
  return null
}

function findSessionFile(sessionId) {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(sessionId)) return null
  const root = path.join(HOME, 'sessions')
  const direct = pickSessionFile(path.join(root, sessionId))
  if (direct) return direct
  let wsDirs = []
  try {
    wsDirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return null
  }
  for (const ws of wsDirs) {
    const p = pickSessionFile(path.join(root, ws, sessionId))
    if (p) return p
  }
  return null
}

function loadSession(sessionId) {
  const file = findSessionFile(sessionId)
  if (!file) return null
  let text
  try {
    const buf = fs.readFileSync(file)
    text = file.endsWith('.zstd') ? zlib.zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8')
  } catch (e) {
    return { error: `无法读取会话记录：${e?.message || e}` }
  }
  const lines = text.split('\n')
  let header = {}
  try {
    header = JSON.parse(lines[0] || '{}')
  } catch {}
  const cwd = typeof header.cwd === 'string' && header.cwd ? header.cwd : null
  const createdAt = typeof header.createdAt === 'number' ? header.createdAt : 0
  let title = ''
  let lastTime = createdAt
  let toolCallCount = 0
  const toolCalls = []
  const turns = []
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line) continue
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof e.time === 'number' && e.time > lastTime) lastTime = e.time
    if (e.type === 'session/title') {
      const t = e.data && e.data.title
      if (typeof t === 'string' && t.trim()) title = t.trim()
    } else if (e.type === 'turn/start') {
      turns.push({ turn: e.data ? e.data.turn : undefined, start: e.time, end: null })
    } else if (e.type === 'turn/end') {
      let target = null
      for (let j = turns.length - 1; j >= 0; j--) {
        if (turns[j].end == null) {
          target = turns[j]
          break
        }
      }
      if (target) target.end = e.time
    } else if (e.type === 'tool/call') {
      toolCallCount++
      const a = e.data && e.data.arguments
      if (typeof a === 'string') toolCalls.push(a.length > 40000 ? a.slice(0, 40000) : a)
      else if (a !== undefined) {
        try {
          toolCalls.push(JSON.stringify(a).slice(0, 40000))
        } catch {}
      }
    }
  }
  const rawOpenTurn = turns.length > 0 && turns[turns.length - 1].end == null
  const staleOpen = rawOpenTurn && Date.now() - lastTime > 30 * 60 * 1000
  let intervals = turns.filter((t) => typeof t.start === 'number').map((t) => [t.start, typeof t.end === 'number' ? t.end : lastTime])
  if (intervals.length === 0 && createdAt) intervals = [[createdAt, lastTime || createdAt]]
  intervals = mergeIntervals(intervals.map(([a, b]) => [a - MARGIN_MS, b + MARGIN_MS]))
  return {
    sessionId,
    file,
    cwd,
    createdAt,
    lastTime,
    title: title || '未命名任务',
    toolCallCount,
    toolCalls,
    openTurn: rawOpenTurn && !staleOpen,
    staleOpen,
    intervals,
  }
}

// ------------------------------------------------- classification helpers

function parentHasProjectMarker(dir, cache) {
  if (cache.has(dir)) return cache.get(dir)
  let has = false
  try {
    const names = new Set(fs.readdirSync(dir))
    for (const m of PROJECT_MARKERS) {
      if (names.has(m)) {
        has = true
        break
      }
    }
  } catch {}
  cache.set(dir, has)
  return has
}

function isJunkDir(name, parentDir, markerCache) {
  const lower = name.toLowerCase()
  if (JUNK_DIR_NAMES.has(lower)) return true
  if (lower.endsWith('.egg-info')) return true
  if (BUILD_DIR_NAMES.has(lower)) return parentHasProjectMarker(parentDir, markerCache)
  return false
}

function junkFileKind(name) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.pyc') || lower.endsWith('.pyo')) return 'deps'
  if (lower.endsWith('.tmp') || lower.endsWith('.temp') || lower.endsWith('.tsbuildinfo')) return 'temp'
  if (name.startsWith('~$')) return 'temp'
  if (lower === '.ds_store' || lower === 'thumbs.db') return 'temp'
  return null
}

function dirSize(dir) {
  let bytes = 0
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const de of entries) {
      const full = path.join(cur, de.name)
      if (de.isSymbolicLink()) continue
      if (de.isDirectory()) stack.push(full)
      else if (de.isFile()) {
        try {
          bytes += fs.lstatSync(full).size
        } catch {}
      }
    }
  }
  return bytes
}

// ------------------------------------------------- software path parsing

function extractTextsFromArgs(argsText) {
  const raw = String(argsText || '')
  try {
    const obj = JSON.parse(raw)
    const parts = []
    const walk = (v, depth) => {
      if (depth > 6 || v == null) return
      if (typeof v === 'string') {
        if (v.length) parts.push(v)
      } else if (Array.isArray(v)) {
        for (const x of v) walk(x, depth + 1)
      } else if (typeof v === 'object') {
        for (const k of Object.keys(v)) walk(v[k], depth + 1)
      }
    }
    walk(obj, 0)
    if (parts.length) return parts.join('\n')
  } catch {}
  return raw
}

function collectSoftwarePathTokens(text, outSet) {
  if (!text) return
  const t = String(text).replace(/\r/g, '')
  const add = (s) => {
    if (s && typeof s === 'string') outSet.add(s.trim())
  }
  let m
  const varRe = /\b(?:dst|dest|destination|out|outdir|out_dir|output|target|extract_to|extract_dir|install_dir|installdir|appdir|app_dir|savedir|save_dir|download_dir|downloadDir)\s*=\s*(?:r|R)?(['"])([^'"\n]+)\1/g
  while ((m = varRe.exec(t))) add(m[2])
  const dirRe = /\/DIR\s*=\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"']+))/gi
  while ((m = dirRe.exec(t))) add(m[1] || m[2] || m[3])
  const flagRe = /(?:^|\s)(?:-DestinationPath|-OutFile|--output|--out|--dir|--dest|-o|-d|-C)\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"']+))/g
  while ((m = flagRe.exec(t))) add(m[1] || m[2] || m[3])
  const fileRe = /(?:[A-Za-z]:[\\/]|\/[A-Za-z]\/)[^\s"'`|<>;]+?\.(?:exe|msi|msix|zip|7z|rar|apk|iso|tgz)(?![A-Za-z0-9])/gi
  while ((m = fileRe.exec(t))) add(m[0])
}

function normalizeSoftwarePath(raw) {
  let s = String(raw || '').trim()
  if (!s) return null
  s = s.replace(/^["']+|["']+$/g, '')
  const msys = s.match(/^\/([A-Za-z])\/(.*)$/)
  if (msys) s = `${msys[1].toUpperCase()}:\\${msys[2].replace(/\//g, '\\')}`
  else if (/^[A-Za-z]:[\\/]/.test(s)) s = s.replace(/\//g, '\\')
  else return null
  try {
    s = path.win32.normalize(s)
  } catch {
    return null
  }
  return /^[A-Za-z]:\\/.test(s) ? s : null
}

function pathTouchedInWindow(p, intervals) {
  let st
  try {
    st = fs.lstatSync(p)
  } catch {
    return false
  }
  if (st.isSymbolicLink()) return false
  if (st.isFile()) return inIntervals(st.mtimeMs, intervals)
  if (!st.isDirectory()) return false
  if (inIntervals(st.mtimeMs, intervals)) return true
  const stack = [p]
  let visited = 0
  while (stack.length && visited < 400) {
    const d = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      continue
    }
    for (const de of entries) {
      if (de.isSymbolicLink()) continue
      const full = path.join(d, de.name)
      let s2
      try {
        s2 = fs.lstatSync(full)
      } catch {
        continue
      }
      if (s2.isSymbolicLink()) continue
      visited++
      if (inIntervals(s2.mtimeMs, intervals)) return true
      if (de.isDirectory()) stack.push(full)
      if (visited >= 400) break
    }
  }
  return false
}

function looksLikeSoftwareDir(dir) {
  const stack = [[dir, 0]]
  let seen = 0
  while (stack.length && seen < 250) {
    const [d, depth] = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      continue
    }
    for (const de of entries) {
      seen++
      const lower = de.name.toLowerCase()
      if (de.isFile() && /\.(exe|dll|msi|msix)$/.test(lower)) return true
      if (de.isDirectory() && depth < 2 && lower !== 'node_modules' && lower !== '.git') {
        stack.push([path.join(d, de.name), depth + 1])
      }
      if (seen >= 250) break
    }
  }
  return false
}

function listCacheRoots() {
  const home = os.homedir()
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
  const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
  return [
    path.join(local, 'uv', 'cache'),
    path.join(local, 'pip', 'Cache'),
    path.join(local, 'npm-cache'),
    path.join(local, 'pnpm', 'store'),
    path.join(local, 'Yarn', 'Cache'),
    path.join(local, 'ms-playwright'),
    path.join(home, '.cache', 'huggingface'),
    path.join(home, '.cache', 'torch'),
    path.join(roaming, 'npm', 'cache'),
  ]
}

function softwareRoots(cwd) {
  const roots = []
  if (cwd) roots.push(cwd)
  roots.push(path.join(os.homedir(), 'Downloads'))
  roots.push(process.env.TEMP || process.env.TMP || os.tmpdir())
  for (const r of listCacheRoots()) roots.push(r)
  roots.push(HOME)
  return roots
}

function isSoftwareFile(p) {
  const lower = String(p || '').toLowerCase()
  if (lower.endsWith('.tar.gz')) return true
  return SOFTWARE_FILE_EXTS.has(path.extname(lower))
}

function extractSoftwareCandidates(session) {
  const items = []
  const notes = []
  if (!session.toolCalls || !session.toolCalls.length || !session.intervals.length) return { items, notes }
  const tokens = new Set()
  for (const raw of session.toolCalls) collectSoftwarePathTokens(extractTextsFromArgs(raw), tokens)
  const normalized = new Map()
  for (const t of tokens) {
    const p = normalizeSoftwarePath(t)
    if (!p) continue
    const key = p.toLowerCase()
    if (!normalized.has(key)) normalized.set(key, p)
  }
  const roots = softwareRoots(session.cwd)
  const candidates = []
  for (const p of normalized.values()) {
    let st
    try {
      st = fs.lstatSync(p)
    } catch {
      continue
    }
    if (st.isSymbolicLink()) continue
    if (!pathTouchedInWindow(p, session.intervals)) continue
    const allowed = roots.some((r) => isWithin(r, p))
    if (st.isDirectory()) {
      if (!looksLikeSoftwareDir(p)) continue
      if (!allowed) {
        notes.push(`检测到安装在受保护位置的软件目录，未列入自动清理：${p}`)
        continue
      }
      candidates.push({ path: p, size: dirSize(p), kind: 'dir', group: 'software', display: p })
    } else if (st.isFile()) {
      if (!isSoftwareFile(p)) continue
      if (!allowed) {
        notes.push(`检测到受保护位置的安装包，未列入自动清理：${p}`)
        continue
      }
      candidates.push({ path: p, size: st.size, kind: 'file', group: 'software', display: p })
    }
  }
  const sorted = candidates.slice().sort((a, b) => a.path.length - b.path.length)
  const keptDirs = []
  for (const it of sorted) {
    if (keptDirs.some((d) => isWithin(d, it.path))) continue
    items.push(it)
    if (it.kind === 'dir') keptDirs.push(it.path)
  }
  return { items, notes }
}

function extractPackageOps(session) {
  const ops = []
  const seen = new Set()
  const add = (manager, pkgId) => {
    if (!pkgId) return
    const id = pkgId.replace(/^["']|["']$/g, '')
    if (!id) return
    const key = `${manager}:${id.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    ops.push({ manager, pkgId: id })
  }
  const text = (session.toolCalls || []).map((t) => extractTextsFromArgs(t)).join('\n')
  let m
  const wgRe = /\bwinget\s+install\s+([^|;&\n]+)/gi
  while ((m = wgRe.exec(text))) {
    const rest = m[1]
    const idm = rest.match(/(?:--id|-id)\s+["']?([^\s"']+)/i)
    if (idm) add('winget', idm[1])
    else {
      const tok = rest.trim().split(/\s+/).find((x) => x && !x.startsWith('-'))
      if (tok) add('winget', tok)
    }
  }
  const scRe = /\bscoop\s+install\s+([^\s|;&"']+)/gi
  while ((m = scRe.exec(text))) add('scoop', m[1])
  const chRe = /\bchoco\s+install\s+([^|;&\n]+)/gi
  while ((m = chRe.exec(text))) {
    const rest = m[1]
    const idm = rest.match(/(?:--package|-pkg|-package)\s+["']?([^\s"']+)/i)
    if (idm) add('choco', idm[1])
    else {
      const tok = rest.trim().split(/\s+/).find((x) => x && !x.startsWith('-'))
      if (tok) add('choco', tok)
    }
  }
  return ops
}

const FILE_GROUP_ORDER = ['software', 'deps', 'caches', 'downloads', 'temp']

function dedupeFileGroups(groups) {
  const all = []
  for (const key of FILE_GROUP_ORDER) {
    const g = groups[key]
    if (!g) continue
    for (const it of g.items) all.push({ it, key })
  }
  all.sort((a, b) => a.it.path.length - b.it.path.length || FILE_GROUP_ORDER.indexOf(a.key) - FILE_GROUP_ORDER.indexOf(b.key))
  const keptDirs = []
  const seen = new Set()
  const buckets = {}
  for (const key of FILE_GROUP_ORDER) buckets[key] = []
  for (const { it, key } of all) {
    const low = it.path.toLowerCase()
    if (seen.has(low)) continue
    seen.add(low)
    if (keptDirs.some((d) => isWithin(d, it.path))) continue
    if (it.kind === 'dir') keptDirs.push(it.path)
    buckets[key].push(it)
  }
  for (const key of FILE_GROUP_ORDER) {
    const g = groups[key]
    if (!g) continue
    g.items = buckets[key]
    g.count = g.items.length
    g.bytes = g.items.reduce((s, it) => s + (Number(it.size) || 0), 0)
  }
}

// ------------------------------------------------------------- scanners

function scanWorkspaceJunk(cwd, intervals) {
  const deps = []
  const temp = []
  const markerCache = new Map()
  const stack = [cwd]
  while (stack.length) {
    const dir = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const de of entries) {
      const full = path.join(dir, de.name)
      if (de.isSymbolicLink()) continue
      let st
      try {
        st = fs.lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) {
        if (de.name === '.git') continue
        if (isJunkDir(de.name, dir, markerCache)) {
          if (inIntervals(st.mtimeMs, intervals)) {
            deps.push({ path: full, size: dirSize(full), kind: 'dir', group: 'deps', display: relDisplay(cwd, full) })
          }
          continue
        }
        stack.push(full)
      } else if (st.isFile()) {
        if (!inIntervals(st.mtimeMs, intervals)) continue
        const kind = junkFileKind(de.name)
        if (!kind) continue
        const item = { path: full, size: st.size, kind: 'file', group: kind === 'deps' ? 'deps' : 'temp', display: relDisplay(cwd, full) }
        if (kind === 'deps') deps.push(item)
        else temp.push(item)
      }
    }
  }
  return { deps, temp }
}

function scanCacheFiles(intervals) {
  const out = []
  for (const root of listCacheRoots()) {
    if (!fs.existsSync(root)) continue
    const stack = [root]
    while (stack.length) {
      const dir = stack.pop()
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const de of entries) {
        const full = path.join(dir, de.name)
        if (de.isSymbolicLink()) continue
        let st
        try {
          st = fs.lstatSync(full)
        } catch {
          continue
        }
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) {
          if (de.name === '.git') continue
          stack.push(full)
        } else if (st.isFile() && inIntervals(st.mtimeMs, intervals)) {
          out.push({ path: full, size: st.size, kind: 'file', group: 'caches', display: full })
        }
      }
    }
  }
  return out
}

function scanDownloads(intervals) {
  const root = path.join(os.homedir(), 'Downloads')
  const out = []
  if (!fs.existsSync(root)) return out
  const stack = [{ dir: root, depth: 0 }]
  while (stack.length) {
    const { dir, depth } = stack.pop()
    if (depth > 3) continue
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const de of entries) {
      const full = path.join(dir, de.name)
      if (de.isSymbolicLink()) continue
      let st
      try {
        st = fs.lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) stack.push({ dir: full, depth: depth + 1 })
      else if (st.isFile() && inIntervals(st.mtimeMs, intervals)) {
        out.push({ path: full, size: st.size, kind: 'file', group: 'downloads', display: full })
      }
    }
  }
  return out
}

function scanTempItems(intervals, cwd) {
  const out = []
  const addTop = (root, filterName) => {
    let entries
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
    } catch {
      return
    }
    for (const de of entries) {
      if (filterName && !filterName(de.name)) continue
      const full = path.join(root, de.name)
      if (de.isSymbolicLink()) continue
      let st
      try {
        st = fs.lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      if (!inIntervals(st.mtimeMs, intervals)) continue
      if (st.isDirectory()) out.push({ path: full, size: dirSize(full), kind: 'dir', group: 'temp', display: full })
      else if (st.isFile()) out.push({ path: full, size: st.size, kind: 'file', group: 'temp', display: full })
    }
  }
  const tempRoot = process.env.TEMP || process.env.TMP || os.tmpdir()
  addTop(tempRoot, (n) => n.startsWith('dsh-'))
  addTop(path.join(HOME, 'cache', 'scratch'), null)
  if (cwd) addTop(path.join(cwd, 'cache', 'scratch'), null)
  return out
}

const PS_LIST_PROCESS =
  "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;" +
  "$ErrorActionPreference='SilentlyContinue';" +
  "$o = Get-CimInstance Win32_Process | ForEach-Object { $c=0; try { $d=$_.CreationDate; if ($d -is [datetime]) { $c=([DateTimeOffset]$d).ToUnixTimeMilliseconds() } } catch {};" +
  " [pscustomobject]@{ pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; name=[string]$_.Name; created=[long]$c; cmd=[string]$_.CommandLine; exe=[string]$_.ExecutablePath } };" +
  " if ($o) { $o | ConvertTo-Json -Depth 3 -Compress } else { '[]' }"

async function listSystemProcesses() {
  if (!IS_WIN) return { error: '仅支持 Windows' }
  try {
    const stdout = await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_LIST_PROCESS], 25000)
    const parsed = JSON.parse(stdout.trim() || '[]')
    const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : []
    return { list }
  } catch (e) {
    return { error: e?.message || String(e) }
  }
}

async function scanSessionProcesses(intervals, cwd) {
  const res = await listSystemProcesses()
  if (res.error) return { items: [], note: `无法读取进程列表：${res.error}` }
  const all = res.list
  const byPid = new Map()
  for (const p of all) if (p && typeof p.pid === 'number') byPid.set(p.pid, p)
  const selfChain = new Set()
  let cur = process.pid
  for (let i = 0; i < 64 && cur; i++) {
    selfChain.add(cur)
    const p = byPid.get(cur)
    if (!p) break
    cur = p.ppid
  }
  const cwdLower = String(cwd || '').toLowerCase()
  const cwdFwd = cwdLower.replace(/\\/g, '/')
  const dshInstall = String(process.env.DSH_INSTALL_DIR || '').toLowerCase()
  const items = []
  const seen = new Set()
  for (const p of all) {
    if (!p || typeof p.pid !== 'number') continue
    if (p.pid === process.pid || selfChain.has(p.pid)) continue
    if (!(p.created > 0) || !inIntervals(p.created, intervals)) continue
    const nameLc = String(p.name || '').toLowerCase()
    if (SYSTEM_PROC_NAMES.has(nameLc)) continue
    const cmd = String(p.cmd || '')
    const exePath = String(p.exe || '')
    const hay = `${cmd} ${exePath}`.toLowerCase()
    if (hay.includes('deepseek harness')) continue
    if (dshInstall && hay.includes(dshInstall)) continue
    let related = false
    if (cwdLower && hay.includes(cwdLower)) related = true
    if (!related && cwdFwd && hay.includes(cwdFwd)) related = true
    if (!related) continue
    if (seen.has(p.pid)) continue
    seen.add(p.pid)
    items.push({
      pid: p.pid,
      ppid: p.ppid,
      name: String(p.name || ''),
      exe: exePath,
      cmd: cmd.length > 300 ? `${cmd.slice(0, 300)}…` : cmd,
      created: p.created,
    })
  }
  return { items, note: '' }
}

// -------------------------------------------- transaction recording (v2)

const liveTurns = new Map()
const pendingPreimages = new Map()

function txPath(sessionId) {
  const safe = String(sessionId || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_')
  return path.join(TX_DIR, `${safe}.json`)
}

function loadTx(sessionId) {
  const raw = readJsonFile(txPath(sessionId), null)
  if (!raw || typeof raw !== 'object') return { sessionId, turns: [] }
  if (!Array.isArray(raw.turns)) raw.turns = []
  return raw
}

function saveTx(sessionId, tx) {
  try {
    writeJsonFile(txPath(sessionId), tx)
  } catch {}
}

function putBlobBuffer(buf) {
  const sha = sha256(buf)
  const file = path.join(BLOB_DIR, sha)
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(BLOB_DIR, { recursive: true })
      const tmp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, buf)
      fs.renameSync(tmp, file)
    }
  } catch {}
  return sha
}

function getBlob(sha) {
  try {
    return fs.readFileSync(path.join(BLOB_DIR, String(sha)))
  } catch {
    return null
  }
}

function capturePreimage(p, baseCwd) {
  try {
    const abs = path.isAbsolute(p) ? path.normalize(p) : path.resolve(baseCwd || process.cwd(), p)
    const st = fs.lstatSync(abs)
    if (st.isSymbolicLink() || !st.isFile()) return null
    if (st.size > PREIMAGE_MAX_BYTES) return null
    const buf = fs.readFileSync(abs)
    return { path: abs, existed: true, beforeSha: putBlobBuffer(buf), afterSha: hashOfFile(abs), time: Date.now() }
  } catch {
    const abs = path.isAbsolute(p) ? path.normalize(p) : path.resolve(baseCwd || process.cwd(), p)
    return { path: abs, existed: false, beforeSha: null, afterSha: hashOfFile(abs), time: Date.now() }
  }
}

function patchTargetsFromArgs(args) {
  const paths = new Set()
  if (!args || typeof args !== 'object') return paths
  for (const k of ['file_path', 'filePath', 'path', 'notebook_path']) {
    if (typeof args[k] === 'string' && args[k]) paths.add(args[k])
  }
  for (const k of ['input', 'patch', 'patch_text', 'content']) {
    const text = typeof args[k] === 'string' ? args[k] : ''
    if (!text.includes('*** ')) continue
    const re = /^\*\*\* (?:Update|Add|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm
    let m
    while ((m = re.exec(text))) {
      const t = (m[1] || m[2] || '').trim()
      if (t) paths.add(t)
    }
  }
  return paths
}

function buildManifest(root) {
  const map = new Map()
  if (!root) return map
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const de of entries) {
      if (de.isSymbolicLink()) continue
      const full = path.join(dir, de.name)
      let st
      try {
        st = fs.lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) {
        if (de.name === '.git') continue
        stack.push(full)
      } else if (st.isFile()) {
        map.set(full, { size: st.size, mtimeMs: Math.round(st.mtimeMs) })
      }
    }
  }
  return map
}

function diffManifests(before, after) {
  const created = []
  const modified = []
  const deleted = []
  for (const [p, cur] of after) {
    const prev = before.get(p)
    if (!prev) created.push({ path: p, size: cur.size })
    else if (prev.size !== cur.size || Math.abs(prev.mtimeMs - cur.mtimeMs) > 1) modified.push({ path: p, size: cur.size })
  }
  for (const p of before.keys()) if (!after.has(p)) deleted.push({ path: p })
  return { created, modified, deleted }
}

const PS_ENV_SNAPSHOT = `
$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$progs = @()
foreach ($k in @('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')) {
  $progs += Get-ItemProperty $k | Where-Object { $_.DisplayName } | ForEach-Object { [pscustomobject]@{ key=[string]$_.PSPath; name=[string]$_.DisplayName; version=[string]$_.DisplayVersion; uninstall=[string]$_.UninstallString; quiet=[string]$_.QuietUninstallString; loc=[string]$_.InstallLocation } }
}
$svc = @(Get-Service | ForEach-Object { [string]$_.Name })
$tasks = @(Get-ScheduledTask | ForEach-Object { [string]($_.TaskPath + $_.TaskName) })
$envU = @{}
$ek = Get-Item 'HKCU:\\Environment'
if ($ek) { foreach ($p in $ek.Property) { $envU[$p] = [string][Environment]::GetEnvironmentVariable($p, 'User') } }
$envM = @{}
$mk = Get-Item 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'
if ($mk) { foreach ($p in $mk.Property) { $envM[$p] = [string][Environment]::GetEnvironmentVariable($p, 'Machine') } }
[pscustomobject]@{ programs=$progs; services=$svc; tasks=$tasks; envUser=$envU; envMachine=$envM } | ConvertTo-Json -Depth 6 -Compress
`

async function captureEnvSnapshot() {
  if (!IS_WIN) return null
  try {
    const stdout = await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_ENV_SNAPSHOT], 30000)
    const j = JSON.parse(String(stdout).trim() || 'null')
    if (!j || typeof j !== 'object') return null
    const arr = (v) => (Array.isArray(v) ? v : v ? [v] : [])
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
    return {
      programs: arr(j.programs),
      services: arr(j.services),
      tasks: arr(j.tasks),
      envUser: obj(j.envUser),
      envMachine: obj(j.envMachine),
    }
  } catch {
    return null
  }
}

function diffEnvSnapshots(before, after) {
  const out = { programsAdded: [], servicesAdded: [], tasksAdded: [], envUserChanged: [], envMachineChanged: [] }
  if (!before || !after) return out
  const bk = new Set((before.programs || []).map((p) => p && p.key))
  for (const p of after.programs || []) if (p && p.key && !bk.has(p.key)) out.programsAdded.push(p)
  const bs = new Set(before.services || [])
  for (const s of after.services || []) if (!bs.has(s)) out.servicesAdded.push(s)
  const bt = new Set(before.tasks || [])
  for (const t of after.tasks || []) if (!bt.has(t)) out.tasksAdded.push(t)
  const diffEnv = (A, B) => {
    const res = []
    const x = A && typeof A === 'object' ? A : {}
    const y = B && typeof B === 'object' ? B : {}
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (x[k] !== y[k]) res.push({ name: k, before: x[k] == null ? null : String(x[k]), after: y[k] == null ? null : String(y[k]) })
    }
    return res
  }
  out.envUserChanged = diffEnv(before.envUser, after.envUser)
  out.envMachineChanged = diffEnv(before.envMachine, after.envMachine)
  return out
}

function sessionCwdOf(session) {
  try {
    if (session && session.header && typeof session.header.cwd === 'string' && session.header.cwd) return session.header.cwd
    if (session && typeof session.cwd === 'string' && session.cwd) return session.cwd
    const id = sessionIdOf(session)
    if (id) {
      const s = loadSession(id)
      if (s && !s.error && s.cwd) return s.cwd
    }
  } catch {}
  return null
}

function sessionIdOf(session) {
  try {
    if (!session) return null
    if (typeof session.id === 'string') return session.id
    if (typeof session.sessionId === 'string') return session.sessionId
    if (session.header && typeof session.header.id === 'string') return session.header.id
  } catch {}
  return null
}

function beginTurn(sessionId, session, event) {
  try {
    const cwd = sessionCwdOf(session)
    liveTurns.set(sessionId, {
      turn: event && event.data ? event.data.turn : null,
      startTime: (event && event.time) || Date.now(),
      preimages: [],
      cwd,
      manifestPromise: Promise.resolve().then(() => buildManifest(cwd)),
      envPromise: captureEnvSnapshot(),
    })
  } catch {}
}

async function finalizeTurn(sessionId, session, event) {
  const live = liveTurns.get(sessionId)
  if (!live) return
  liveTurns.delete(sessionId)
  try {
    const cwd = live.cwd || sessionCwdOf(session)
    const [startManifest, startEnv] = await Promise.all([live.manifestPromise, live.envPromise])
    const endManifest = buildManifest(cwd)
    const diff = diffManifests(startManifest, endManifest)
    const endEnv = await captureEnvSnapshot()
    const envDiff = diffEnvSnapshots(startEnv, endEnv)
    const record = {
      turn: live.turn,
      startTime: live.startTime,
      endTime: (event && event.time) || Date.now(),
      cwd,
      created: diff.created,
      modified: diff.modified,
      deleted: diff.deleted,
      preimages: live.preimages,
      programsAdded: envDiff.programsAdded,
      servicesAdded: envDiff.servicesAdded,
      tasksAdded: envDiff.tasksAdded,
      envUserChanged: envDiff.envUserChanged,
      envMachineChanged: envDiff.envMachineChanged,
    }
    const tx = loadTx(sessionId)
    tx.sessionId = sessionId
    tx.cwd = cwd || tx.cwd || null
    const idx = tx.turns.findIndex((t) => t && t.startTime === record.startTime)
    if (idx >= 0) tx.turns[idx] = record
    else tx.turns.push(record)
    tx.updatedAt = Date.now()
    saveTx(sessionId, tx)
  } catch {}
}

function execKeyOf(exec) {
  return `${(exec && exec.agent && exec.agent.id) || 'anon'}:${(exec && (exec.callId || exec.id)) || ''}`
}

const PREIMAGE_TOOLS = new Set(['write', 'edit', 'apply_patch'])

function captureToolPreimages(exec) {
  if (!exec || !PREIMAGE_TOOLS.has(exec.name)) return
  const session = exec.agent && exec.agent.session
  const sessionId = sessionIdOf(session)
  if (!sessionId) return
  const live = liveTurns.get(sessionId)
  if (!live) return
  const targets = patchTargetsFromArgs(exec.arguments)
  if (!targets.size) return
  const records = []
  let i = 0
  for (const t of targets) {
    if (i++ >= 50) break
    const rec = capturePreimage(t, live.cwd || sessionCwdOf(session))
    if (rec) records.push(rec)
  }
  if (records.length) pendingPreimages.set(execKeyOf(exec), { sessionId, records })
}

function completeToolPreimages(exec) {
  const key = execKeyOf(exec)
  const p = pendingPreimages.get(key)
  if (!p) return
  pendingPreimages.delete(key)
  const now = Date.now()
  for (const rec of p.records) {
    rec.afterSha = hashOfFile(rec.path)
    rec.time = rec.time || now
  }
  const live = liveTurns.get(p.sessionId)
  if (live) {
    live.preimages.push(...p.records)
    return
  }
  try {
    const tx = loadTx(p.sessionId)
    const last = tx.turns[tx.turns.length - 1]
    if (last) {
      last.preimages = Array.isArray(last.preimages) ? last.preimages : []
      last.preimages.push(...p.records)
      saveTx(p.sessionId, tx)
    }
  } catch {}
}

// ------------------------------------------------------- quarantine / undo

function movePath(src, dst) {
  try {
    fs.renameSync(src, dst)
    return
  } catch (e) {
    if (e.code !== 'EXDEV') throw e
  }
  fs.cpSync(src, dst, { recursive: true, errorOnExist: true, force: false })
  fs.rmSync(src, { recursive: true, force: true })
}

function quarantineItems(items) {
  const qid = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const qdir = path.join(QUARANTINE_DIR, qid)
  const itemsDir = path.join(qdir, 'items')
  fs.mkdirSync(itemsDir, { recursive: true })
  const entries = []
  const failures = []
  let freedBytes = 0
  let index = 0
  for (const it of items) {
    try {
      const storedName = String(index)
      const stored = path.join(itemsDir, storedName)
      movePath(it.path, stored)
      entries.push({ originalPath: it.path, storedName, kind: it.kind, size: Number(it.size) || 0 })
      freedBytes += Number(it.size) || 0
      index++
    } catch (e) {
      failures.push({ path: it.path, error: String(e?.code || e?.message || e).slice(0, 200) })
    }
  }
  writeJsonFile(path.join(qdir, 'manifest.json'), { id: qid, createdAt: Date.now(), entries })
  return { qid, qdir, entries, failures, freedBytes }
}

function undoCleanup(historyId) {
  const list = readHistory()
  const entry = list.find((e) => e && e.id === historyId)
  if (!entry) return { ok: false, error: { code: 'not-found', message: '找不到这次清理记录' } }
  if (entry.undone) return { ok: false, error: { code: 'already-undone', message: '这次清理已经撤销过了' } }
  if (!entry.quarantineDir || !fs.existsSync(entry.quarantineDir)) {
    return { ok: false, error: { code: 'not-undoable', message: '这次清理没有可撤销的文件（可能只卸载了程序、还原了文件或结束了进程）' } }
  }
  const manifest = readJsonFile(path.join(entry.quarantineDir, 'manifest.json'), null)
  if (!manifest || !Array.isArray(manifest.entries)) return { ok: false, error: { code: 'not-undoable', message: '隔离区清单缺失' } }
  const restored = []
  const failures = []
  const remaining = []
  for (const e of manifest.entries) {
    const stored = path.join(entry.quarantineDir, 'items', e.storedName)
    if (fs.existsSync(e.originalPath)) {
      failures.push({ path: e.originalPath, error: '原位置已存在，未覆盖' })
      remaining.push(e)
      continue
    }
    try {
      fs.mkdirSync(path.dirname(e.originalPath), { recursive: true })
      movePath(stored, e.originalPath)
      restored.push(e.originalPath)
    } catch (err) {
      failures.push({ path: e.originalPath, error: String(err?.message || err).slice(0, 200) })
      remaining.push(e)
    }
  }
  if (remaining.length === 0) {
    try {
      fs.rmSync(entry.quarantineDir, { recursive: true, force: true })
    } catch {}
    entry.undone = true
    entry.undoable = false
    entry.quarantineDir = null
  } else {
    writeJsonFile(path.join(entry.quarantineDir, 'manifest.json'), { ...manifest, entries: remaining })
  }
  writeHistory(list)
  return { ok: true, value: { restored: restored.length, failures } }
}

function purgeQuarantine() {
  try {
    const days = readSettings().quarantineKeepDays
    if (!fs.existsSync(QUARANTINE_DIR)) return
    const cutoff = Date.now() - days * 24 * 3600 * 1000
    let list = null
    for (const dir of fs.readdirSync(QUARANTINE_DIR)) {
      const qdir = path.join(QUARANTINE_DIR, dir)
      const manifest = readJsonFile(path.join(qdir, 'manifest.json'), null)
      const created = manifest && manifest.createdAt ? manifest.createdAt : 0
      if (created && created < cutoff) {
        try {
          fs.rmSync(qdir, { recursive: true, force: true })
        } catch {
          continue
        }
        if (list === null) list = readHistory()
        let changed = false
        for (const e of list) {
          if (e && e.quarantineDir === qdir) {
            e.undoable = false
            e.quarantineDir = null
            e.purged = true
            changed = true
          }
        }
        if (changed) writeHistory(list)
      }
    }
  } catch {}
}

// -------------------------------------------------------------- restore

function restoreModifiedItem(it) {
  const before = it.beforeSha ? getBlob(it.beforeSha) : null
  if (it.beforeSha && !before) return { ok: false, error: '原文件备份缺失' }
  let cur = null
  try {
    cur = fs.existsSync(it.path) ? hashOfFile(it.path) : null
  } catch {}
  if (it.beforeSha && cur && cur === it.beforeSha) return { ok: true, skipped: 'already' }
  if (cur !== null && it.afterSha && cur !== it.afterSha) return { ok: false, error: '文件之后又被修改过，未覆盖' }
  if (cur !== null && !it.afterSha) return { ok: false, error: '文件之后又被修改过，未覆盖' }
  try {
    if (!it.beforeSha) {
      if (cur !== null) fs.rmSync(it.path, { force: true })
      return { ok: true, deleted: true }
    }
    fs.mkdirSync(path.dirname(it.path), { recursive: true })
    fs.writeFileSync(it.path, before)
    return { ok: true, restored: true }
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) }
  }
}

// ------------------------------------------------------- uninstall / system

function escPs(s) {
  return String(s).replace(/'/g, "''")
}

async function runCmdScript(cmdString) {
  const trimmed = String(cmdString || '').trim()
  if (!trimmed) throw new Error('没有卸载命令')
  const dir = path.join(DATA_DIR, 'tmp')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `uninst-${process.pid}-${Date.now()}.cmd`)
  fs.writeFileSync(file, `@echo off\r\ncall ${trimmed}\r\n`, 'utf8')
  try {
    await execFileP('cmd.exe', ['/d', '/c', file], 300000)
  } finally {
    try {
      fs.rmSync(file, { force: true })
    } catch {}
  }
}

function msiCommandOf(s) {
  const m = String(s || '').match(/\{[0-9A-Fa-f-]{36}\}/)
  if (!m) return null
  return `msiexec.exe /x ${m[0]} /qn /norestart`
}

async function uninstallProgram(prog) {
  const raw = String(prog.quiet || prog.uninstall || '').trim()
  if (!raw) throw new Error('没有卸载命令')
  let cmd = raw
  if (/msiexec/i.test(raw)) {
    const msi = msiCommandOf(raw)
    if (msi) cmd = msi
  }
  await runCmdScript(cmd)
}

async function uninstallPackageOp(op) {
  const id = String(op.pkgId || '').replace(/^['"]|['"]$/g, '')
  if (!id) throw new Error('包名为空')
  const q = escPs(id)
  if (op.manager === 'winget') {
    await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `winget uninstall --id '${q}' --silent --accept-source-agreements --disable-interactivity`], 180000)
  } else if (op.manager === 'scoop') {
    await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `scoop uninstall '${q}'`], 180000)
  } else if (op.manager === 'choco') {
    await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `choco uninstall '${q}' -y`], 180000)
  } else {
    throw new Error(`未知包管理器：${op.manager}`)
  }
}

async function rollbackSystemItem(it) {
  if (it.kind === 'service') {
    try {
      await execFileP('sc.exe', ['stop', it.name], 20000)
    } catch {}
    await execFileP('sc.exe', ['delete', it.name], 30000)
  } else if (it.kind === 'task') {
    await execFileP('schtasks.exe', ['/Delete', '/TN', it.name, '/F'], 30000)
  } else if (it.kind === 'env') {
    const scope = it.scope === 'Machine' ? 'Machine' : 'User'
    const ps =
      it.before == null
        ? `[Environment]::SetEnvironmentVariable('${escPs(it.name)}', $null, '${scope}')`
        : `[Environment]::SetEnvironmentVariable('${escPs(it.name)}', '${escPs(String(it.before))}', '${scope}')`
    await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 30000)
  } else {
    throw new Error(`未知系统项：${it.kind}`)
  }
}

// --------------------------------------------------------------- collect

function emptyGroup() {
  return { bytes: 0, count: 0, items: [], note: '' }
}

function addItem(group, item) {
  if (!item.id) item.id = item.pid != null ? `p:${item.pid}` : item.path ? `f:${item.path}` : `i:${group.items.length}`
  group.items.push(item)
  group.count += 1
  group.bytes += Number(item.size) || 0
}

function classifyRecordedPath(p, cwd) {
  if (isKeptPath(p)) return null
  if (cwd && isWithin(cwd, p)) {
    const rel = path.relative(cwd, p)
    const parts = rel.split(path.sep)
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i].toLowerCase()
      if (JUNK_DIR_NAMES.has(part) || part.endsWith('.egg-info') || BUILD_DIR_NAMES.has(part)) return 'deps'
      if (part === 'cache' && (parts[i + 1] || '').toLowerCase() === 'scratch') return 'temp'
    }
    const jk = junkFileKind(path.basename(p))
    if (jk) return jk === 'deps' ? 'deps' : 'temp'
    if (isSoftwareFile(p)) return 'software'
  }
  if (isWithin(path.join(os.homedir(), 'Downloads'), p)) return 'downloads'
  if (listCacheRoots().some((r) => isWithin(r, p))) return 'caches'
  const tempRoot = process.env.TEMP || process.env.TMP || os.tmpdir()
  if (isWithin(tempRoot, p)) return 'temp'
  if (isSoftwareFile(p) && softwareRoots(cwd).some((r) => isWithin(r, p))) return 'software'
  return null
}

const SETTING_OF_GROUP = {
  deps: 'cleanDeps',
  software: 'cleanSoftware',
  downloads: 'cleanDownloads',
  caches: 'cleanCaches',
  temp: 'cleanTemp',
}

function applyRecordedTurns(groups, session, settings, tx) {
  if (!tx || !tx.turns || !tx.turns.length) return
  const created = new Map()
  const modified = new Map()
  const programs = new Map()
  const systemItems = []
  for (const turn of tx.turns) {
    for (const c of turn.created || []) if (c && c.path) created.set(c.path.toLowerCase(), c)
    for (const p of turn.preimages || []) {
      if (!p || !p.path) continue
      const key = p.path.toLowerCase()
      const cur = modified.get(key)
      if (!cur) {
        modified.set(key, {
          path: p.path,
          beforeSha: p.beforeSha || null,
          existed: p.existed !== false,
          afterSha: p.afterSha || null,
          time: p.time || 0,
        })
      } else {
        cur.afterSha = p.afterSha || cur.afterSha
      }
    }
    for (const pr of turn.programsAdded || []) if (pr && pr.key) programs.set(pr.key, pr)
    for (const s of turn.servicesAdded || []) systemItems.push({ kind: 'service', name: s })
    for (const t of turn.tasksAdded || []) systemItems.push({ kind: 'task', name: t })
    for (const e of turn.envUserChanged || []) systemItems.push({ kind: 'env', scope: 'User', name: e.name, before: e.before ?? null, after: e.after ?? null })
    for (const e of turn.envMachineChanged || []) systemItems.push({ kind: 'env', scope: 'Machine', name: e.name, before: e.before ?? null, after: e.after ?? null })
  }
  // created files (precise attribution) not already covered by dir items
  const coveredDirs = []
  for (const k of FILE_GROUP_ORDER) for (const it of groups[k].items) if (it.kind === 'dir') coveredDirs.push(it.path)
  for (const c of created.values()) {
    const p = c.path
    if (!p || !fs.existsSync(p)) continue
    if (coveredDirs.some((d) => isWithin(d, p))) continue
    const g = classifyRecordedPath(p, session.cwd)
    if (!g) continue
    if (settings[SETTING_OF_GROUP[g]] === false) continue
    try {
      const st = fs.lstatSync(p)
      if (st.isSymbolicLink()) continue
      addItem(groups[g], { path: p, size: st.isFile() ? st.size : 0, kind: st.isFile() ? 'file' : 'dir', group: g, display: relDisplay(session.cwd, p), recorded: true })
    } catch {}
  }
  // modified files (restorable from pre-images)
  if (settings.restoreModified) {
    for (const m of modified.values()) {
      if (isKeptPath(m.path)) continue
      if (!m.existed && !m.beforeSha) {
        // was created by the tool; created-file handling covers it
        continue
      }
      const cur = fs.existsSync(m.path) ? hashOfFile(m.path) : null
      if (m.beforeSha && cur === m.beforeSha) continue
      if (cur !== null && m.afterSha && cur !== m.afterSha) continue
      if (cur !== null && !m.afterSha) continue
      addItem(groups.modified, {
        id: 'm:' + m.path,
        path: m.path,
        kind: 'modified',
        group: 'modified',
        beforeSha: m.beforeSha,
        afterSha: m.afterSha,
        existed: m.existed,
        size: 0,
        display: '还原 ' + relDisplay(session.cwd, m.path),
      })
    }
  }
  // new programs (registry diff) + package-manager installs parsed from commands
  if (settings.cleanPrograms) {
    for (const pr of programs.values()) {
      addItem(groups.programs, {
        id: 'prog:' + pr.key,
        kind: 'program',
        group: 'programs',
        key: pr.key,
        name: pr.name,
        version: pr.version,
        uninstall: pr.uninstall,
        quiet: pr.quiet,
        loc: pr.loc,
        size: 0,
        display: `${pr.name || ''}${pr.version ? ' ' + pr.version : ''}`.trim(),
      })
    }
    for (const op of extractPackageOps(session)) {
      addItem(groups.programs, {
        id: `pkg:${op.manager}:${op.pkgId}`,
        kind: 'pkg',
        group: 'programs',
        manager: op.manager,
        pkgId: op.pkgId,
        size: 0,
        display: `${op.manager}：${op.pkgId}`,
      })
    }
  }
  // services / scheduled tasks / environment changes
  if (settings.cleanSystem) {
    const seen = new Set()
    for (const it of systemItems) {
      const id = it.kind === 'env' ? `env:${it.scope}:${it.name}` : `${it.kind}:${it.name}`
      if (seen.has(id)) continue
      seen.add(id)
      addItem(groups.system, {
        id,
        kind: it.kind,
        scope: it.scope,
        name: it.name,
        before: it.before,
        group: 'system',
        size: 0,
        display: it.kind === 'service' ? `服务：${it.name}` : it.kind === 'task' ? `计划任务：${it.name}` : `环境变量：${it.scope} ${it.name}`,
      })
    }
  }
}

function mergeRecordedData(groups, session, settings) {
  try {
    applyRecordedTurns(groups, session, settings, loadTx(session.sessionId))
  } catch {}
}

// ----------------------------------------------------- external agents

function sanitizeKey(s) {
  return String(s || 'x').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}

function externalDir(agent, sessionId) {
  return path.join(DATA_DIR, 'agents', sanitizeKey(agent), sanitizeKey(sessionId))
}

function externalTxPath(agent, sessionId) {
  return path.join(externalDir(agent, sessionId), 'tx.json')
}

function loadExternalTx(agent, sessionId) {
  const raw = readJsonFile(externalTxPath(agent, sessionId), null)
  if (!raw || typeof raw !== 'object') return { agent, sessionId, cwd: null, title: `${agent} · ${sessionId}`, turns: [] }
  if (!Array.isArray(raw.turns)) raw.turns = []
  return raw
}

function saveExternalTx(agent, sessionId, tx) {
  writeJsonFile(externalTxPath(agent, sessionId), tx)
}

function parseExternalSessionId(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.startsWith('ext:')) return null
  const rest = sessionId.slice(4)
  const i = rest.indexOf(':')
  if (i <= 0 || i >= rest.length - 1) return null
  return { agent: rest.slice(0, i), sid: rest.slice(i + 1) }
}

function listExternalSessions() {
  const root = path.join(DATA_DIR, 'agents')
  const out = []
  try {
    for (const ag of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ag.isDirectory()) continue
      let sids = []
      try {
        sids = fs.readdirSync(path.join(root, ag.name), { withFileTypes: true }).filter((d) => d.isDirectory())
      } catch {}
      for (const sd of sids) {
        const tx = readJsonFile(path.join(root, ag.name, sd.name, 'tx.json'), null)
        if (!tx) continue
        out.push({
          sessionId: `ext:${ag.name}:${sd.name}`,
          agent: ag.name,
          title: tx.title || `${ag.name} · ${sd.name}`,
          cwd: tx.cwd || null,
          turns: Array.isArray(tx.turns) ? tx.turns.length : 0,
          updatedAt: tx.updatedAt || 0,
        })
      }
    }
  } catch {}
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  return out
}

function collectExternalData(sessionId) {
  const ext = parseExternalSessionId(sessionId)
  if (!ext) return { ok: false, error: { code: 'bad-request', message: '外部会话 id 必须是 ext:<agent>:<session>' } }
  const tx = loadExternalTx(ext.agent, ext.sid)
  const session = {
    sessionId: `ext:${ext.agent}:${ext.sid}`,
    title: tx.title || `${ext.agent} · ${ext.sid}`,
    cwd: tx.cwd || null,
    openTurn: false,
    staleOpen: false,
    intervals: [],
    toolCalls: [],
    toolCallCount: 0,
  }
  const settings = readSettings()
  const groups = {
    deps: emptyGroup(),
    downloads: emptyGroup(),
    caches: emptyGroup(),
    temp: emptyGroup(),
    software: emptyGroup(),
    modified: emptyGroup(),
    programs: emptyGroup(),
    system: emptyGroup(),
    processes: { count: 0, items: [], note: '' },
  }
  try {
    applyRecordedTurns(groups, session, settings, tx)
  } catch {}
  for (const k of FILE_GROUP_ORDER) groups[k].items = groups[k].items.filter((it) => !isKeptPath(it.path))
  dedupeFileGroups(groups)
  const notes = []
  if (!tx.cwd) notes.push('外部会话记录缺少工作目录，只显示已记录的文件差异。')
  return { ok: true, value: { session, settings, groups, notes } }
}

function listDshSessions() {
  const root = path.join(HOME, 'sessions')
  const items = []
  const seen = new Set()
  let wsDirs = []
  try {
    wsDirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {}
  for (const ws of wsDirs) {
    let sids = []
    try {
      sids = fs.readdirSync(path.join(root, ws), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    } catch {}
    for (const sid of sids) {
      if (seen.has(sid)) continue
      if (!pickSessionFile(path.join(root, ws, sid))) continue
      seen.add(sid)
      let title = sid
      let updatedAt = 0
      let cwd = null
      try {
        const s = loadSession(sid)
        if (s && !s.error) {
          title = s.title
          updatedAt = s.lastTime || 0
          cwd = s.cwd || null
        }
      } catch {}
      items.push({ sessionId: sid, title, source: 'dsh', cwd, updatedAt })
    }
  }
  items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  return items
}

async function collectSessionData(sessionId) {
  if (typeof sessionId === 'string' && sessionId.startsWith('ext:')) return collectExternalData(sessionId)
  purgeQuarantine()
  const session = loadSession(sessionId)
  if (!session) {
    return { ok: false, error: { code: 'session-not-found', message: '找不到这个任务的会话记录（可能还没有产生记录）。' } }
  }
  if (session.error) {
    return { ok: false, error: { code: 'session-unreadable', message: session.error } }
  }
  const settings = readSettings()
  const groups = {
    deps: emptyGroup(),
    downloads: emptyGroup(),
    caches: emptyGroup(),
    temp: emptyGroup(),
    software: emptyGroup(),
    modified: emptyGroup(),
    programs: emptyGroup(),
    system: emptyGroup(),
    processes: { count: 0, items: [], note: '' },
  }
  const notes = []
  const intervals = session.intervals
  if (!intervals.length) notes.push('这个任务没有可用的时间窗口，无法扫描。')
  if (session.staleOpen) notes.push('上次任务记录没有正常结束（可能 DSH 被关闭过），已按已结束任务处理。')

  if (intervals.length) {
    if (settings.cleanSoftware) {
      const sw = extractSoftwareCandidates(session)
      for (const it of sw.items) addItem(groups.software, it)
      for (const n of sw.notes) notes.push(n)
    }
    if ((settings.cleanDeps || settings.cleanTemp) && session.cwd) {
      const ws = scanWorkspaceJunk(session.cwd, intervals)
      if (settings.cleanDeps) for (const it of ws.deps) addItem(groups.deps, it)
      if (settings.cleanTemp) for (const it of ws.temp) addItem(groups.temp, it)
    } else if (settings.cleanDeps && !session.cwd) {
      notes.push('找不到任务的工作目录，跳过工作区扫描。')
    }
    if (settings.cleanCaches) for (const it of scanCacheFiles(intervals)) addItem(groups.caches, it)
    if (settings.cleanDownloads) for (const it of scanDownloads(intervals)) addItem(groups.downloads, it)
    if (settings.cleanTemp) for (const it of scanTempItems(intervals, session.cwd)) addItem(groups.temp, it)
    if (settings.cleanProcesses) {
      if (session.openTurn) {
        groups.processes.note = '任务仍在运行，暂不结束进程。'
      } else {
        const procs = await scanSessionProcesses(intervals, session.cwd)
        groups.processes.items = procs.items.map((p) => ({ ...p, id: `p:${p.pid}` }))
        groups.processes.count = procs.items.length
        groups.processes.note = procs.note || ''
      }
    }
  }
  try {
    mergeRecordedData(groups, session, settings)
  } catch {}
  // keep-paths filter for file groups + dedupe
  for (const k of FILE_GROUP_ORDER) groups[k].items = groups[k].items.filter((it) => !isKeptPath(it.path))
  dedupeFileGroups(groups)
  return { ok: true, value: { session, settings, groups, notes } }
}

function sanitizeItem(it) {
  const o = {
    id: it.id || (it.path ? `f:${it.path}` : ''),
    display: it.display || it.path || it.name || '',
    size: Number(it.size) || 0,
    kind: it.kind || 'file',
  }
  if (it.path) o.path = it.path
  if (it.pid != null) o.pid = it.pid
  if (it.name) o.name = it.name
  if (it.version) o.version = it.version
  if (it.manager) o.manager = it.manager
  if (it.pkgId) o.pkgId = it.pkgId
  if (it.scope) o.scope = it.scope
  return o
}

function trimGroup(group, limit) {
  const total = group.items.length
  const sorted = group.items.slice().sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0))
  const items = sorted.slice(0, limit).map(sanitizeItem)
  return { bytes: group.bytes, count: group.count, items, truncated: total > limit, total, note: group.note || '' }
}

function previewPayload(data) {
  const { session, settings, groups, notes } = data
  const out = {
    sessionId: session.sessionId,
    title: session.title,
    cwd: session.cwd,
    running: session.openTurn,
    toolCallCount: session.toolCallCount,
    settings,
    notes,
    groups: {},
    totalBytes: 0,
    totalCount: 0,
  }
  for (const key of ['software', 'deps', 'downloads', 'caches', 'temp', 'modified', 'programs', 'system']) {
    const g = trimGroup(groups[key], CLIENT_ITEM_LIMIT)
    out.groups[key] = g
    out.totalBytes += g.bytes
    out.totalCount += g.count
  }
  out.groups.processes = {
    count: groups.processes.count,
    items: groups.processes.items.slice(0, CLIENT_ITEM_LIMIT).map((p) => ({
      id: `p:${p.pid}`,
      pid: p.pid,
      name: p.name,
      exe: p.exe,
      cmd: p.cmd,
      display: p.cmd || p.exe || p.name,
    })),
    truncated: groups.processes.items.length > CLIENT_ITEM_LIMIT,
    total: groups.processes.items.length,
    note: groups.processes.note || '',
  }
  return out
}

// ------------------------------------------------------------------ clean

function isDeletable(it, groupName, cwd, downloadsRoot, tempRoot, scratchRoot, cacheRoots) {
  const p = it && it.path
  if (typeof p !== 'string' || !p) return false
  try {
    const st = fs.lstatSync(p)
    if (st.isSymbolicLink()) return false
  } catch {
    return false
  }
  if (it.recorded) return true
  if (groupName === 'deps') {
    if (!cwd || !isWithin(cwd, p)) return false
    if (it.kind === 'dir') return isJunkDir(path.basename(p), path.dirname(p), new Map())
    return junkFileKind(path.basename(p)) === 'deps'
  }
  if (groupName === 'software') {
    const inAllowed =
      (cwd && isWithin(cwd, p)) ||
      isWithin(downloadsRoot, p) ||
      isWithin(tempRoot, p) ||
      isWithin(scratchRoot, p) ||
      cacheRoots.some((r) => isWithin(r, p))
    if (!inAllowed) return false
    if (it.kind === 'dir') return looksLikeSoftwareDir(p)
    return isSoftwareFile(p)
  }
  if (groupName === 'downloads') return isWithin(downloadsRoot, p)
  if (groupName === 'caches') return cacheRoots.some((r) => isWithin(r, p))
  if (groupName === 'temp') {
    if (isWithin(tempRoot, p) || isWithin(scratchRoot, p)) return true
    if (cwd && isWithin(path.join(cwd, 'cache', 'scratch'), p)) return true
    if (cwd && isWithin(cwd, p)) return junkFileKind(path.basename(p)) !== null
    return false
  }
  return false
}

async function killProcessTree(pid) {
  await execFileP('taskkill.exe', ['/F', '/T', '/PID', String(pid)], 12000)
}

async function cleanSession(sessionId, selection) {
  const data = typeof sessionId === 'string' && sessionId.startsWith('ext:') ? collectExternalData(sessionId) : await collectSessionData(sessionId)
  if (!data.ok) return data
  const { session, settings, groups } = data.value
  if (session.openTurn) {
    return { ok: false, error: { code: 'session-running', message: '这个任务还在运行，等它结束后再清理。' } }
  }
  const selected = Array.isArray(selection) ? new Set(selection.map(String)) : null
  const pick = (items) => (!selected ? items : items.filter((it) => selected.has(it.id)))
  const cwd = session.cwd
  const downloadsRoot = path.join(os.homedir(), 'Downloads')
  const tempRoot = process.env.TEMP || process.env.TMP || os.tmpdir()
  const scratchRoot = path.join(HOME, 'cache', 'scratch')
  const cacheRoots = listCacheRoots()
  const historyId = `clean-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const result = {
    id: historyId,
    sessionId: session.sessionId,
    title: session.title,
    freedBytes: 0,
    deleted: 0,
    killed: 0,
    restored: 0,
    uninstalled: 0,
    rolledBack: 0,
    undoable: false,
    quarantineDir: null,
    failures: [],
  }

  // 1) processes
  if (settings.cleanProcesses) {
    const items = pick(groups.processes.items)
    if (items.length) {
      const pidSet = new Set(items.map((p) => p.pid))
      const roots = items.filter((p) => !pidSet.has(p.ppid))
      for (const r of roots) {
        try {
          await killProcessTree(r.pid)
          result.killed += 1
        } catch (e) {
          result.failures.push({ path: `进程 ${r.pid} (${r.name})`, error: String(e?.message || e).slice(0, 200) })
        }
      }
    }
  }

  // 2) restore modified files
  if (settings.restoreModified) {
    for (const it of pick(groups.modified.items)) {
      const r = restoreModifiedItem(it)
      if (r.ok) result.restored += 1
      else result.failures.push({ path: it.path, error: r.error || '还原失败' })
    }
  }

  // 3) uninstall new programs / packages
  if (settings.cleanPrograms) {
    for (const it of pick(groups.programs.items)) {
      try {
        if (it.kind === 'program') await uninstallProgram(it)
        else if (it.kind === 'pkg') await uninstallPackageOp({ manager: it.manager, pkgId: it.pkgId })
        result.uninstalled += 1
      } catch (e) {
        result.failures.push({ path: it.display || it.name || it.pkgId, error: String(e?.message || e).slice(0, 200) })
      }
    }
  }

  // 4) roll back services / tasks / env
  if (settings.cleanSystem) {
    for (const it of pick(groups.system.items)) {
      try {
        await rollbackSystemItem(it)
        result.rolledBack += 1
      } catch (e) {
        result.failures.push({ path: it.display || it.name, error: String(e?.message || e).slice(0, 200) })
      }
    }
  }

  // 5) move file-like leftovers into quarantine
  const toQuarantine = []
  for (const groupName of FILE_GROUP_ORDER) {
    for (const it of pick(groups[groupName].items)) {
      if (!isDeletable(it, groupName, cwd, downloadsRoot, tempRoot, scratchRoot, cacheRoots)) {
        result.failures.push({ path: it.path, error: '安全校验未通过，已跳过' })
        continue
      }
      toQuarantine.push(it)
    }
  }
  if (toQuarantine.length) {
    const q = quarantineItems(toQuarantine)
    result.freedBytes = q.freedBytes
    result.deleted = q.entries.length
    result.failures.push(...q.failures)
    if (q.entries.length) {
      result.undoable = true
      result.quarantineDir = q.qdir
    }
  }

  const entry = {
    id: historyId,
    time: Date.now(),
    sessionId: session.sessionId,
    title: session.title,
    freedBytes: result.freedBytes,
    deleted: result.deleted,
    killed: result.killed,
    restored: result.restored,
    uninstalled: result.uninstalled,
    rolledBack: result.rolledBack,
    failures: result.failures.length,
    undoable: result.undoable,
    quarantineDir: result.quarantineDir,
  }
  try {
    pushHistory(entry)
  } catch {}
  return { ok: true, value: result }
}

// ------------------------------------------------------------------ HTTP

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

async function dispatch(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: { code: 'bad-request', message: '请求体无效' } }
  switch (body.op) {
    case 'settings.get':
      return { ok: true, value: readSettings() }
    case 'settings.save':
      return { ok: true, value: saveSettings(body.settings || body.patch) }
    case 'history.list':
      return { ok: true, value: { items: readHistory().slice(0, 50) } }
    case 'sessions.list': {
      const items = listDshSessions()
      for (const e of listExternalSessions()) {
        items.push({ sessionId: e.sessionId, title: e.title, source: e.agent, cwd: e.cwd, updatedAt: e.updatedAt })
      }
      items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      return { ok: true, value: { items: items.slice(0, 300) } }
    }
    case 'preview': {
      if (typeof body.sessionId !== 'string' || !body.sessionId) return { ok: false, error: { code: 'bad-request', message: '缺少 sessionId' } }
      const data = await collectSessionData(body.sessionId)
      if (!data.ok) return data
      return { ok: true, value: previewPayload(data.value) }
    }
    case 'clean': {
      if (typeof body.sessionId !== 'string' || !body.sessionId) return { ok: false, error: { code: 'bad-request', message: '缺少 sessionId' } }
      if (body.confirm !== true) return { ok: false, error: { code: 'not-confirmed', message: '需要用户确认后才能清理' } }
      return cleanSession(body.sessionId, Array.isArray(body.selection) ? body.selection : null)
    }
    case 'undo': {
      if (typeof body.id !== 'string' || !body.id) return { ok: false, error: { code: 'bad-request', message: '缺少清理记录 id' } }
      return undoCleanup(body.id)
    }
    default:
      return { ok: false, error: { code: 'unknown-op', message: `未知操作：${String(body.op)}` } }
  }
}

async function handleRequest(request) {
  try {
    if (request.method !== 'POST') return json({ ok: false, error: { code: 'bad-method', message: '只支持 POST' } }, 405)
    const ct = String(request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (ct !== 'application/json') return json({ ok: false, error: { code: 'bad-content-type', message: 'content-type 必须是 application/json' } }, 415)
    let body
    try {
      body = await request.json()
    } catch {
      return json({ ok: false, error: { code: 'bad-json', message: '请求体不是合法 JSON' } }, 400)
    }
    return json(await dispatch(body))
  } catch (e) {
    return json({ ok: false, error: { code: 'failed', message: String(e?.message || e) } }, 500)
  }
}

export function apply(ctx) {
  ctx.inject(['connection'], (scope) => {
    const connection = scope.connection
    if (connection === undefined) return
    scope.effect(
      () =>
        connection.fetch.register({
          path: '/api/ai-cleanup/api',
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: handleRequest,
        }),
      'ai-cleanup api route',
    )
  })
  try {
    ctx.on('session/event', (session, event) => {
      try {
        if (!session || !event) return
        const sessionId = sessionIdOf(session)
        if (!sessionId) return
        if (event.type === 'turn/start') beginTurn(sessionId, session, event)
        else if (event.type === 'turn/end') finalizeTurn(sessionId, session, event).catch(() => {})
      } catch {}
    })
    ctx.on('tools/execute', async (exec, next) => {
      try {
        const sid = sessionIdOf(exec && exec.agent && exec.agent.session)
        const live = sid ? liveTurns.get(sid) : null
        if (live && live.manifestPromise) await live.manifestPromise
      } catch {}
      try {
        captureToolPreimages(exec)
      } catch {}
      return next()
    })
    ctx.on('tools/post-execute', async (exec, result, next) => {
      const res = await next()
      try {
        completeToolPreimages(exec)
      } catch {}
      return res
    })
  } catch {}
  try {
    ctx.logger.info('[ai-cleanup] host loaded (v0.2)')
  } catch {}
}

/** Exposed for CLI / MCP / local verification scripts; not part of the public surface. */
export const _internals = {
  loadSession,
  collectSessionData,
  previewPayload,
  cleanSession,
  dispatch,
  readSettings,
  saveSettings,
  readHistory,
  listCacheRoots,
  scanWorkspaceJunk,
  extractSoftwareCandidates,
  extractPackageOps,
  isDeletable,
  isJunkDir,
  junkFileKind,
  handleRequest,
  loadTx,
  saveTx,
  buildManifest,
  diffManifests,
  captureEnvSnapshot,
  diffEnvSnapshots,
  beginTurn,
  finalizeTurn,
  undoCleanup,
  quarantineItems,
  getBlob,
  putBlobBuffer,
  capturePreimage,
  isKeptPath,
  purgeQuarantine,
  isSoftwareFile,
  rollbackSystemItem,
  uninstallPackageOp,
  applyRecordedTurns,
  collectExternalData,
  externalDir,
  externalTxPath,
  loadExternalTx,
  saveExternalTx,
  listExternalSessions,
  parseExternalSessionId,
  listDshSessions,
}
