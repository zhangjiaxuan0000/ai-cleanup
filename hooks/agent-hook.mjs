#!/usr/bin/env node
/**
 * Generic pre/post tool hook for external coding agents (Claude Code, Codex,
 * Cursor, Gemini CLI, Copilot CLI, ...). Reads the hook payload as JSON on
 * stdin, records a filesystem manifest diff per tool call plus pre-images of
 * edited files into <DSH_HOME>/ai-cleanup/agents/<agent>/<session>/tx.json.
 *
 * Usage (wire into the agent's hook config):
 *   node hooks/agent-hook.mjs --agent claude --pre     # on PreToolUse
 *   node hooks/agent-hook.mjs --agent claude --post    # on PostToolUse
 * If --pre/--post is omitted, hook_event_name in the payload decides.
 * Always exits 0 and prints nothing, so it can never break the calling agent.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import process from 'node:process'

async function readStdin() {
  if (process.stdin.isTTY) return ''
  const chunks = []
  for await (const c of process.stdin) chunks.push(c)
  return Buffer.concat(chunks).toString('utf8')
}
function writeJson(file, v) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(v))
  fs.renameSync(tmp, file)
}
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
function sanitize(s) {
  return String(s || 'x').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}
function hashFile(p) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
  } catch {
    return null
  }
}

async function main() {
  const argv = process.argv.slice(2)
  let mode = ''
  let agent = process.env.AI_CLEANUP_AGENT || ''
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--pre') mode = 'pre'
    else if (a === '--post') mode = 'post'
    else if (a === '--stop' || a === '--end') mode = 'stop'
    else if (a === '--agent') agent = argv[++i] || agent
  }
  const raw = await readStdin()
  let payload = {}
  try {
    payload = JSON.parse(raw || '{}')
  } catch {
    payload = {}
  }
  if (!mode) {
    const ev = String(payload.hook_event_name || payload.hookEventName || payload.event || payload.type || '').toLowerCase()
    if (ev.includes('pre')) mode = 'pre'
    else if (ev.includes('post')) mode = 'post'
    else if (ev.includes('stop') || ev.includes('end')) mode = 'stop'
  }
  if (!mode) return
  if (!agent) agent = String(payload.agent || payload.agent_name || 'agent')
  const sid = String(payload.session_id || payload.sessionId || payload.conversation_id || payload.conversationId || '').trim()
  if (!sid) return
  const cwd = String(payload.cwd || payload.workspace || payload.project_dir || process.cwd())
  const base = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const dir = path.join(base, 'ai-cleanup', 'agents', sanitize(agent), sanitize(sid))
  fs.mkdirSync(dir, { recursive: true })
  const mod = await import('../index.js')
  const I = mod._internals

  if (mode === 'pre') {
    const manifest = I.buildManifest(cwd)
    const entries = {}
    for (const [p, v] of manifest) entries[p] = v
    writeJson(path.join(dir, 'baseline.json'), { at: Date.now(), cwd, entries })
    const preimages = []
    const input = payload.tool_input || payload.toolInput || payload.input || payload.arguments || {}
    if (input && typeof input === 'object') {
      const targets = new Set()
      for (const k of ['file_path', 'filePath', 'path', 'notebook_path']) {
        if (typeof input[k] === 'string' && input[k]) targets.add(input[k])
      }
      for (const k of ['input', 'patch', 'patch_text']) {
        const txt = typeof input[k] === 'string' ? input[k] : ''
        if (!txt.includes('*** ')) continue
        const re = /^\*\*\* (?:Update|Add|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm
        let m
        while ((m = re.exec(txt))) {
          const t = (m[1] || m[2] || '').trim()
          if (t) targets.add(t)
        }
      }
      let n = 0
      for (const t of targets) {
        if (n++ >= 50) break
        const rec = I.capturePreimage(t, cwd)
        if (rec) preimages.push(rec)
      }
    }
    writeJson(path.join(dir, 'pending.json'), { at: Date.now(), cwd, preimages })
    const envFile = path.join(dir, 'env-baseline.json')
    if (!fs.existsSync(envFile)) {
      try {
        const snap = await I.captureEnvSnapshot()
        if (snap) writeJson(envFile, snap)
      } catch {}
    }
  } else if (mode === 'post') {
    const baseline = readJson(path.join(dir, 'baseline.json'))
    const pending = readJson(path.join(dir, 'pending.json'))
    const diff = { created: [], modified: [], deleted: [] }
    if (baseline && baseline.entries) {
      const before = new Map(Object.entries(baseline.entries))
      const after = I.buildManifest(cwd)
      Object.assign(diff, I.diffManifests(before, after))
    }
    const preimages = []
    for (const rec of (pending && pending.preimages) || []) {
      if (!rec || !rec.path) continue
      rec.afterSha = hashFile(rec.path)
      preimages.push(rec)
    }
    const txFile = path.join(dir, 'tx.json')
    const tx = readJson(txFile) || { agent, sessionId: sid, cwd, title: `${agent} · ${sid}`, turns: [] }
    tx.cwd = tx.cwd || cwd
    tx.updatedAt = Date.now()
    if (!Array.isArray(tx.turns)) tx.turns = []
    tx.turns.push({
      turn: null,
      startTime: (baseline && baseline.at) || Date.now(),
      endTime: Date.now(),
      cwd,
      created: diff.created,
      modified: diff.modified,
      deleted: diff.deleted,
      preimages,
      programsAdded: [],
      servicesAdded: [],
      tasksAdded: [],
      envUserChanged: [],
      envMachineChanged: [],
    })
    if (tx.turns.length > 600) tx.turns = tx.turns.slice(-600)
    writeJson(txFile, tx)
    try {
      fs.rmSync(path.join(dir, 'baseline.json'), { force: true })
      fs.rmSync(path.join(dir, 'pending.json'), { force: true })
    } catch {}
  } else if (mode === 'stop') {
    const envFile = path.join(dir, 'env-baseline.json')
    const before = readJson(envFile)
    if (before) {
      const after = await I.captureEnvSnapshot()
      if (after) {
        const d = I.diffEnvSnapshots(before, after)
        const txFile = path.join(dir, 'tx.json')
        const tx = readJson(txFile) || { agent, sessionId: sid, cwd, title: `${agent} · ${sid}`, turns: [] }
        tx.cwd = tx.cwd || cwd
        tx.updatedAt = Date.now()
        if (!Array.isArray(tx.turns)) tx.turns = []
        tx.turns.push({
          turn: null,
          startTime: Date.now(),
          endTime: Date.now(),
          cwd,
          created: [],
          modified: [],
          deleted: [],
          preimages: [],
          programsAdded: d.programsAdded,
          servicesAdded: d.servicesAdded,
          tasksAdded: d.tasksAdded,
          envUserChanged: d.envUserChanged,
          envMachineChanged: d.envMachineChanged,
        })
        if (tx.turns.length > 600) tx.turns = tx.turns.slice(-600)
        writeJson(txFile, tx)
      }
      try {
        fs.rmSync(envFile, { force: true })
      } catch {}
    }
  }
}

main()
  .catch(() => {})
  .finally(() => process.exit(0))
