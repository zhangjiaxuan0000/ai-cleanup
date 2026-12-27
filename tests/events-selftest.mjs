import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const SCR = path.join(os.tmpdir(), 'ac-evselftest-' + process.pid)
fs.rmSync(SCR, { recursive: true, force: true })
const HOME = path.join(SCR, 'home')
const WS = path.join(SCR, 'ws')
fs.mkdirSync(WS, { recursive: true })
fs.writeFileSync(path.join(WS, 'pre.txt'), 'pre')
fs.writeFileSync(path.join(WS, 'src.js'), 'const x = 1\n')
process.env.DSH_HOME = HOME
const TEST_T0 = Date.now() - 1000
const sdir = path.join(HOME, 'sessions', 'ws-a', 'sess-ev-1')
fs.mkdirSync(sdir, { recursive: true })
fs.writeFileSync(
  path.join(sdir, 'session.v4.jsonl'),
  [
    { type: 'session', version: 4, id: 'sess-ev-1', createdAt: TEST_T0, cwd: WS },
    { type: 'turn/start', seq: 1, time: TEST_T0, data: { turn: 1 } },
    { type: 'turn/end', seq: 2, time: TEST_T0 + 5000, data: { turn: 1 } },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n') + '\n',
)

const mod = await import('../index.js')
const handlers = {}
const ctx = {
  inject() {},
  on(name, fn) {
    handlers[name] = fn
  },
  logger: { info() {} },
}
mod.apply(ctx)
console.log('handlers:', Object.keys(handlers))
if (!handlers['session/event'] || !handlers['tools/execute'] || !handlers['tools/post-execute']) throw new Error('event handlers not registered')

const SID = 'sess-ev-1'
const session = { id: SID, header: { cwd: WS } }
const T0 = Date.now() - 1000
handlers['session/event'](session, { type: 'turn/start', time: T0, data: { turn: 1 } })

const file = path.join(WS, 'src.js')
const exec = { name: 'write', callId: 'c1', arguments: { file_path: file }, agent: { id: 'agent1', session } }
let nextCalled = false
await handlers['tools/execute'](exec, async () => {
  nextCalled = true
  fs.writeFileSync(file, 'const x = 2\n')
  fs.writeFileSync(path.join(WS, 'created.txt'), 'new file')
  return { ok: true }
})
await handlers['tools/post-execute'](exec, { ok: true }, async () => ({ ok: true }))
console.log('tool wrapped ok:', nextCalled)

handlers['session/event'](session, { type: 'turn/end', time: Date.now(), data: { turn: 1 } })
await new Promise((r) => setTimeout(r, 1500))
const tx = mod._internals.loadTx(SID)
console.log('tx exists:', fs.existsSync(path.join(HOME, 'ai-cleanup', 'transactions', SID + '.json')), 'turns:', tx.turns.length)
if (tx.turns.length !== 1) throw new Error('turn record missing')
const t = tx.turns[0]
console.log('created:', (t.created || []).map((c) => path.basename(c.path)))
console.log('modified:', (t.modified || []).map((c) => path.basename(c.path)))
console.log('preimages:', JSON.stringify((t.preimages || []).map((p) => ({ f: path.basename(p.path), before: !!p.beforeSha, after: !!p.afterSha, existed: p.existed }))))
if (!(t.created || []).some((c) => c.path.endsWith('created.txt'))) throw new Error('created.txt not recorded')
if (!(t.modified || []).some((c) => c.path.endsWith('src.js'))) throw new Error('modified src.js not recorded')
const pi = (t.preimages || []).find((p) => p.path.endsWith('src.js'))
if (!pi || !pi.beforeSha || !pi.afterSha) throw new Error('src.js preimage missing')

// preview should list modified src.js (restorable); created.txt is plain text → not listed
const data = await mod._internals.collectSessionData(SID)
const pv = mod._internals.previewPayload(data.value)
console.log('modified group:', JSON.stringify(pv.groups.modified.items.map((i) => i.display)))
if (pv.groups.modified.count !== 1) throw new Error('modified group should have 1 item, got ' + pv.groups.modified.count)
console.log('EVENT WIRING SELF-TEST PASSED')
