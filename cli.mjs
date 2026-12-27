#!/usr/bin/env node
/**
 * ai-cleanup CLI — use the cleanup engine from any terminal or agent.
 * Works on DSH sessions and on external sessions recorded by hooks/agent-hook.mjs
 * (external ids look like ext:<agent>:<session>).
 */
import process from 'node:process'

const mod = await import('./index.js')
const I = mod._internals

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const k = a.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        out[k] = next
        i++
      } else out[k] = true
    } else out._.push(a)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const cmd = args._[0]
const asJson = args.json === true

function emit(v) {
  if (asJson) {
    console.log(JSON.stringify(v, null, 2))
    return
  }
  if (v && v.ok === false) {
    console.error(`error: ${v.error?.message || v.error?.code || 'failed'}`)
    process.exitCode = 1
    return
  }
  const value = v && v.ok === true ? v.value : v
  if (value && Array.isArray(value.items)) {
    for (const it of value.items) console.log(JSON.stringify(it))
    return
  }
  console.log(JSON.stringify(value, null, 2))
}

function usage() {
  console.log(`ai-cleanup <command> [options]

Commands:
  sessions [--json]                          list cleanable sessions (DSH + external)
  preview  --session <id> [--json]          show what a session left behind (read-only)
  clean    --session <id> --yes [--select <id,id,...>] [--json]
                                            clean; without --select cleans everything listed
  undo     --id <cleanupId> [--json]        restore a previous cleanup from quarantine
  history  [--json]                         list cleanup history

Environment: DSH_HOME (default ~/.dsh) selects the data folder.
External sessions are recorded by hooks/agent-hook.mjs (see docs/CROSS-AGENT.md).`)
}

if (!cmd || cmd === 'help' || args.help) {
  usage()
  process.exit(0)
}

try {
  if (cmd === 'sessions') {
    emit(await I.dispatch({ op: 'sessions.list' }))
  } else if (cmd === 'preview') {
    if (!args.session || args.session === true) throw new Error('missing --session')
    const r = await I.dispatch({ op: 'preview', sessionId: String(args.session) })
    if (asJson) emit(r)
    else if (r.ok) {
      const v = r.value
      console.log(`session: ${v.sessionId}`)
      console.log(`title:   ${v.title}`)
      console.log(`cwd:     ${v.cwd || '-'}${v.running ? '  [RUNNING]' : ''}`)
      for (const [k, g] of Object.entries(v.groups)) {
        if (!g || !g.count) continue
        console.log(`\n[${k}] ${g.count} item(s), ${(g.bytes / 1048576).toFixed(1)} MB`)
        for (const it of g.items) console.log(`  ${it.id}  |  ${it.display || it.path}`)
        if (g.truncated) console.log(`  … ${g.count - g.items.length} more (use --json for the count)`)
      }
      for (const n of v.notes || []) console.log(`note: ${n}`)
    } else emit(r)
  } else if (cmd === 'clean') {
    if (!args.session || args.session === true) throw new Error('missing --session')
    if (args.yes !== true) throw new Error('refusing to clean without --yes (user confirmation)')
    const selection = args.select && args.select !== true ? String(args.select).split(',').filter(Boolean) : null
    emit(await I.dispatch({ op: 'clean', sessionId: String(args.session), confirm: true, selection }))
  } else if (cmd === 'undo') {
    if (!args.id || args.id === true) throw new Error('missing --id')
    emit(await I.dispatch({ op: 'undo', id: String(args.id) }))
  } else if (cmd === 'history') {
    emit(await I.dispatch({ op: 'history.list' }))
  } else {
    usage()
    process.exitCode = 2
  }
} catch (e) {
  console.error(`error: ${e?.message || e}`)
  process.exitCode = 1
}
