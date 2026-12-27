#!/usr/bin/env node
/**
 * ai-cleanup MCP server (stdio, newline-delimited JSON-RPC 2.0).
 * Any MCP-capable agent can list sessions, preview leftovers and (after user
 * confirmation) clean them, or undo a cleanup. See docs/CROSS-AGENT.md.
 */
import readline from 'node:readline'
import process from 'node:process'

const mod = await import('./index.js')
const I = mod._internals

const TOOLS = [
  {
    name: 'ai_cleanup_list_sessions',
    description: 'List cleanable sessions (DeepSeek Harness sessions plus external agent sessions recorded by hooks) with id, title and source.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'ai_cleanup_preview',
    description: 'Read-only preview of what a session left behind: downloadable software, dependencies, caches, temp files, stray processes, modified files and installed programs/system items. Every item has an id usable as selection.',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  },
  {
    name: 'ai_cleanup_clean',
    description: 'Clean a session’s leftovers. Requires confirm=true, which must come from the user. Optional selection limits cleanup to the given item ids (from preview). Files are moved to a quarantine folder and can be undone; programs are uninstalled and system items rolled back.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        confirm: { type: 'boolean' },
        selection: { type: 'array', items: { type: 'string' } },
      },
      required: ['sessionId', 'confirm'],
      additionalProperties: false,
    },
  },
  {
    name: 'ai_cleanup_undo',
    description: 'Undo a previous cleanup by its history id; restores files from quarantine.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'ai_cleanup_history',
    description: 'List cleanup history entries (id, session, freed bytes, undoable).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

async function callTool(name, a) {
  switch (name) {
    case 'ai_cleanup_list_sessions':
      return I.dispatch({ op: 'sessions.list' })
    case 'ai_cleanup_preview':
      return I.dispatch({ op: 'preview', sessionId: a.sessionId })
    case 'ai_cleanup_clean':
      return I.dispatch({
        op: 'clean',
        sessionId: a.sessionId,
        confirm: a.confirm === true,
        selection: Array.isArray(a.selection) ? a.selection.map(String) : null,
      })
    case 'ai_cleanup_undo':
      return I.dispatch({ op: 'undo', id: a.id })
    case 'ai_cleanup_history':
      return I.dispatch({ op: 'history.list' })
    default:
      return { ok: false, error: { code: 'unknown-tool', message: `unknown tool: ${name}` } }
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', async (line) => {
  const text = String(line || '').trim()
  if (!text) return
  let msg
  try {
    msg = JSON.parse(text)
  } catch {
    return
  }
  if (msg.id === undefined || msg.id === null) return // notification (e.g. notifications/initialized)
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n')
  const replyError = (code, message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code, message } }) + '\n')
  try {
    if (msg.method === 'initialize') {
      const ver = (msg.params && msg.params.protocolVersion) || '2024-11-05'
      return reply({ protocolVersion: ver, capabilities: { tools: {} }, serverInfo: { name: 'dsh-ai-cleanup', version: '0.2.0' } })
    }
    if (msg.method === 'ping') return reply({})
    if (msg.method === 'tools/list') return reply({ tools: TOOLS })
    if (msg.method === 'tools/call') {
      const params = msg.params || {}
      const res = await callTool(params.name, params.arguments || {})
      return reply({ content: [{ type: 'text', text: JSON.stringify(res) }], isError: res && res.ok === false })
    }
    return replyError(-32601, `Method not found: ${msg.method}`)
  } catch (e) {
    return replyError(-32603, String((e && e.message) || e))
  }
})
