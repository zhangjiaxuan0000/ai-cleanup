import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const SCR = path.join(os.tmpdir(), 'ac-selftest-' + process.pid)
fs.rmSync(SCR, { recursive: true, force: true })
const HOME = path.join(SCR, 'home')
const WS = path.join(SCR, 'ws')
const SID = 'session-v2test-0001'
const T0 = Date.UTC(2020, 0, 1)
const T1 = T0 + 60000
const IN = T0 + 30000
process.env.DSH_HOME = HOME

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
function mk(rel, content, mtime) {
  const full = path.join(WS, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
  fs.utimesSync(full, new Date(mtime), new Date(mtime))
  return full
}
mk('junk.tmp', 'tmp', IN)
mk('a/old.tmp', 'old', IN)
mk('node_modules/x/index.js', 'x', IN)
mk('src/app.js', 'new-content', IN)
mk('report.docx', 'PKreport', IN)
for (const d of ['node_modules', 'src', 'a']) fs.utimesSync(path.join(WS, d), new Date(IN), new Date(IN))

const sdir = path.join(HOME, 'sessions', 'ws-a', SID)
fs.mkdirSync(sdir, { recursive: true })
fs.writeFileSync(
  path.join(sdir, 'session.v4.jsonl'),
  [
    { type: 'session', version: 4, id: SID, createdAt: T0, cwd: WS },
    { type: 'turn/start', seq: 1, time: T0, data: { turn: 1 } },
    { type: 'session/title', seq: 2, time: T0 + 1000, data: { title: 'v2 自测' } },
    { type: 'turn/end', seq: 3, time: T1, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n') + '\n',
)

const mod = await import('../index.js')
const I = mod._internals

// pre-image blob + tx record (simulating what the tool hooks record for an edited file)
const beforeSha = I.putBlobBuffer(Buffer.from('old-content'))
I.saveTx(SID, {
  sessionId: SID,
  turns: [
    {
      turn: 1,
      startTime: T0,
      endTime: T1,
      cwd: WS,
      created: [],
      modified: [],
      deleted: [],
      preimages: [{ path: path.join(WS, 'src/app.js'), existed: true, beforeSha, afterSha: sha('new-content'), time: IN }],
      programsAdded: [{ key: 'reg::fake', name: 'FakeApp', version: '1.0', uninstall: '', quiet: '', loc: '' }],
      servicesAdded: ['FakeService'],
      tasksAdded: ['\\FakeTask'],
      envUserChanged: [{ name: 'FAKE_ENV', before: null, after: '1' }],
      envMachineChanged: [],
    },
  ],
})

let data = await I.collectSessionData(SID)
if (!data.ok) throw new Error('collect failed ' + JSON.stringify(data))
let pv = I.previewPayload(data.value)
const summarize = (p) =>
  Object.fromEntries(Object.entries(p.groups).map(([k, g]) => [k, { count: g.count, mb: +(g.bytes / 1048576).toFixed(3), ids: (g.items || []).map((i) => i.id || i.pid) }]))
console.log('preview1:', JSON.stringify(summarize(pv), null, 1).slice(0, 1800))
if (pv.groups.modified.count !== 1) throw new Error('modified should be 1, got ' + pv.groups.modified.count)
if (pv.groups.programs.count !== 1) throw new Error('programs should be 1, got ' + pv.groups.programs.count)
if (pv.groups.system.count < 3) throw new Error('system should be >=3, got ' + pv.groups.system.count)
if (!pv.groups.temp.items.some((i) => i.path.endsWith('junk.tmp'))) throw new Error('junk.tmp missing from temp: ' + JSON.stringify(pv.groups.temp.items.map((i) => i.path)))
if (!pv.groups.deps.items.some((i) => i.path.endsWith('node_modules'))) throw new Error('node_modules missing from deps')

// keepPaths: a/ must be excluded
I.saveSettings({ keepPaths: [path.join(WS, 'a').replace(/\\/g, '/')] })
data = await I.collectSessionData(SID)
pv = I.previewPayload(data.value)
if (pv.groups.temp.items.some((i) => i.path.endsWith('old.tmp'))) throw new Error('keepPaths failed to exclude a/old.tmp')
I.saveSettings({ keepPaths: [] })

// selection: clean only junk.tmp
data = await I.collectSessionData(SID)
pv = I.previewPayload(data.value)
const junkId = pv.groups.temp.items.find((i) => i.path.endsWith('junk.tmp')).id
const r1 = await I.cleanSession(SID, [junkId])
console.log('clean1:', JSON.stringify(r1).slice(0, 500))
if (!r1.ok || r1.value.deleted !== 1) throw new Error('clean1 selection should delete 1')
if (fs.existsSync(path.join(WS, 'junk.tmp'))) throw new Error('junk.tmp should be quarantined')
if (!fs.existsSync(path.join(WS, 'node_modules'))) throw new Error('node_modules should still exist (not selected)')
if (fs.existsSync(path.join(WS, 'junk.tmp'))) throw new Error('still exists')
if (!fs.readFileSync(path.join(WS, 'src/app.js'), 'utf8').includes('new-content')) throw new Error('app.js modified before selection clean')

// undo the first clean -> junk.tmp back
const u1 = I.undoCleanup(r1.value.id)
console.log('undo1:', JSON.stringify(u1))
if (!u1.ok || u1.value.restored !== 1) throw new Error('undo1 failed')
if (!fs.existsSync(path.join(WS, 'junk.tmp'))) throw new Error('junk.tmp not restored by undo')

// now clean everything (no selection) -> node_modules quarantined, app.js restored to old-content
const r2 = await I.cleanSession(SID, null)
console.log('clean2:', JSON.stringify(r2).slice(0, 700))
if (!r2.ok) throw new Error('clean2 failed')
if (!r2.value.restored || r2.value.restored < 1) throw new Error('app.js not restored')
if (fs.readFileSync(path.join(WS, 'src/app.js'), 'utf8') !== 'old-content') throw new Error('app.js content not restored: ' + fs.readFileSync(path.join(WS, 'src/app.js'), 'utf8'))
if (fs.existsSync(path.join(WS, 'node_modules'))) throw new Error('node_modules should be quarantined')
if (r2.value.failures.length) console.log('expected failures (fake program/system):', JSON.stringify(r2.value.failures))
// report.docx untouched
if (!fs.existsSync(path.join(WS, 'report.docx'))) throw new Error('report.docx was touched')

// undo second clean -> node_modules & junk.tmp back; app.js stays restored (documented limitation)
const u2 = I.undoCleanup(r2.value.id)
console.log('undo2:', JSON.stringify(u2))
if (!u2.ok || u2.value.restored < 2) throw new Error('undo2 failed')
if (!fs.existsSync(path.join(WS, 'node_modules')) || !fs.existsSync(path.join(WS, 'junk.tmp'))) throw new Error('undo2 did not restore')
if (fs.readFileSync(path.join(WS, 'src/app.js'), 'utf8') !== 'old-content') throw new Error('app.js should remain restored')

// preview after undo should list remaining items again
data = await I.collectSessionData(SID)
pv = I.previewPayload(data.value)
if (!pv.groups.deps.items.some((i) => i.path.endsWith('node_modules'))) throw new Error('after undo node_modules not listed again')
console.log('V2 SELF-TEST PASSED')
