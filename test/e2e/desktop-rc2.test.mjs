/** Linux host-composition regression, not a Windows Electron test.
 * Usage: node test/e2e/desktop-rc2.test.mjs /path/to/rc2/npm/prefix /path/to/prebuilt.tgz
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const standalone = resolve(process.argv[2])
assert.ok(process.argv[3]?.endsWith('.tgz'), 'Pass the actual prebuilt tarball, not a source checkout or link')
const tarball = resolve(process.argv[3])
const pkg = 'dsh-acp-server'
const req = createRequire(join(standalone, 'package.json'))
assert.equal(JSON.parse(await readFile(join(standalone, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version, '0.2.0-rc.2')
const host = async id => import(pathToFileURL(req.resolve(id)).href)
const { initializeProfileFromDefault, runProfile } = await host('@deepseek-ai/dsh/profile-boot')
const { loadLayeredEnv } = await host('@deepseek-ai/dsh-app-boot')
const { LlmAdapter, createUserMessage } = await host('@deepseek-ai/dsh-llm')
const temp = await mkdtemp(join(tmpdir(), 'acp-rc2-test-'))
const profile = 'desktop-host-fixture'
process.env.DSH_HOME = join(temp, 'home')
process.env.DSH_TELEMETRY_DISABLED = '1'
initializeProfileFromDefault(profile, 'web')
const dir = join(process.env.DSH_HOME, 'profiles', profile)
const manifestFile = join(dir, 'package.json')
const cli = join(standalone, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
const inventory = async () => (await readdir(join(dir, 'node_modules'), {recursive:true})).filter(path =>
  /(^|[\\/])@deepseek-ai(?:[+\\/]|$)/.test(path))
try {
  // Match the desktop-shaped hoisting that made a package in the plugin
  // profile win over the host runtime. Do not disable pnpm auto-install peers.
  await writeFile(join(dir, 'pnpm-workspace.yaml'), 'nodeLinker: hoisted\nautoInstallPeers: true\nstoreDir: '+JSON.stringify(join(temp,'pnpm-store'))+'\ncacheDir: '+JSON.stringify(join(temp,'pnpm-cache'))+'\n')
  const plugin = (method, value) => execFileSync(process.execPath, [cli, 'plugin', '--profile', profile, method, value],
    { cwd: temp, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 90000 })
  const previous = process.env.DSH_ACP_PREVIOUS_TARBALL
  if (previous) {
    plugin('add', resolve(previous))
    assert.ok((await inventory()).some(path => /dsh-scope/.test(path)), 'old tarball should create a shadow dsh-scope')
    console.log('CONTROL: previous tarball installed a second dsh-scope')
    if (process.env.DSH_ACP_TEST_INPLACE_REPLACE !== '1') plugin('remove', pkg)
  }
  plugin('add', tarball)
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
  assert.ok(manifest.dsh.profile.bundles.includes(pkg))
  const installed = JSON.parse(await readFile(join(dir, 'node_modules', pkg, 'package.json'), 'utf8'))
  assert.equal(installed.version, '0.14.2-desktop.2')
  const remaining = await inventory()
  assert.equal(remaining.length, 0, 'Do not start DSH: profile contains host dependency copies: '+remaining.slice(0, 6).join(', '))
  console.log('PASS: real profile installer left no @deepseek-ai packages in profile node_modules')
} catch (error) {
  console.error(error.stdout ?? '', error.stderr ?? '')
  await rm(temp,{recursive:true,force:true})
  throw error
}
const patch = join(temp, 'fixture.yml')
// Approximate Desktop's host-owned workspace service with the real Web
// provider at a differently named seat. This is not the archive provider.
await writeFile(patch, `- id: workspace
  disabled: true
- id: web-runtime
  config:
    openBrowser: false
    printUrl: false
- id: session-title-llm
  disabled: true
- insert:
    - id: archive-workspace-fixture
      name: '@deepseek-ai/dsh-workspace'
`)

let ctx
const abort = new AbortController()
try {
  ;({ ctx } = await runProfile({ environment: loadLayeredEnv(profile), profile, patchFiles: [patch], args: ['--host', '127.0.0.1', '--port', '0', '--no-open'] }))
  const presets = await ctx.agentPresets.list()
  assert.ok(presets.length > 0)
  assert.deepEqual(presets.filter(p => p.broken).map(p => p.id), [], 'native preset registry contains broken presets')
  console.log('PASS: native presets healthy:', presets.length)
  const marker = randomUUID()
  const recall = 'Test: recall the preceding marker.'
  const ack = 'Fixture acknowledged the marker.'
  const ok = 'Fixture saw both previous messages.'
  let recalled = false
  const provider = 'local-rc2-fixture', model = 'offline'
  class Fixture extends LlmAdapter {
    async listModels() { return [{ provider, id: model, name: model }] }
    async *stream({ messages }) {
      const match = (role, text) => messages.some(m => m.role === role && JSON.stringify(m.content).includes(text))
      const isRecall = match('user', recall)
      if (isRecall) recalled = match('user', marker) && match('assistant', ack)
      const text = isRecall ? (recalled ? ok : 'Prior messages missing') : ack
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter([provider], new Fixture())
  await ctx.agentDefaultModel.saveSelection({ provider, model })
  const cwd = join(temp, 'fixture-project')
  await mkdir(cwd)
  const ws = await ctx.workspaceRegistry.create(cwd)
  assert.ok(ws.id)
  const sessionId = randomUUID(), preset = 'standard'
  const { agent } = await ctx.agents.create({ sessionId, meta: { cwd, workspaceId: ws.id, agentPreset: preset }, agentOptions: { provider, model }, setup: c => ctx.agentPresets.mount(c, preset).then(() => undefined) })
  await agent.followup(createUserMessage({ source: { kind: 'user', rpcId: randomUUID() }, content: [{ type: 'text', text: marker }] }))
  await agent.whenIdle()
  const base = 'http://127.0.0.1:' + ctx.webServer.port
  assert.equal(await (await fetch(base + '/acp/healthz')).text(), 'ok')
  const headers = { 'content-type': 'application/json' }
  const send = (id, method, params = {}) => fetch(base + '/acp', { headers, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: AbortSignal.timeout(8000) })
  const init = { protocolVersion: 1, clientCapabilities: { _meta: { 'dsh/extensions': true } } }
  const anonymous = await send(0, 'initialize', init)
  assert.equal(anonymous.status, 401)
  const urls = []
  if (!ctx.connection.authenticatedUrl) ctx.emit(ctx.webServer, 'webserver/entry-url', base + '/', urls)
  const entry = ctx.connection.authenticatedUrl?.(base + '/') ?? urls.find(x => x.open)?.url
  assert.ok(entry)
  const exchange = await fetch(entry, { redirect: 'manual' })
  const cookie = exchange.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie)
  headers.cookie = cookie
  const response = await send(1, 'initialize', init)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).result.protocolVersion, 1)
  headers['acp-connection-id'] = response.headers.get('acp-connection-id')
  assert.ok(headers['acp-connection-id'])
  // A queued response causes the SSE headers to flush without waiting for a heartbeat.
  const streaming = fetch(base + '/acp/stream', { headers, signal: abort.signal })
  await send(2, 'dsh/sessions/list')
  const stream = await streaming
  assert.match(stream.headers.get('content-type'), /text\/event-stream/)
  const pending = new Map()
  void (async () => {
    let buffer = ''
    try {
      for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk
        for (let split; (split = buffer.indexOf('\n\n')) !== -1;) {
          const line = buffer.slice(0, split).split('\n').find(l => l.startsWith('data: '))
          buffer = buffer.slice(split + 2)
          if (!line) continue
          const message = JSON.parse(line.slice(6))
          pending.get(message.id)?.(message)
        }
      }
    } catch (error) { if (!abort.signal.aborted) console.error(error) }
  })()
  let i = 2
  const rpc = async (method, params) => {
    const id = ++i
    const reply = new Promise((resolve, reject) => {
      const alarm = setTimeout(() => reject(new Error('Timeout: ' + method)), 10000)
      pending.set(id, msg => { clearTimeout(alarm); pending.delete(id); resolve(msg) })
    })
    assert.equal((await send(id, method, params)).status, 202)
    return await reply
  }
  const call = async (m, p) => {
    const r = await rpc(m, p)
    assert.ok(r.result, JSON.stringify(r))
    return r.result
  }
  assert.equal((await rpc('dsh/remote/invoke', { endpoint: 'workspace/list', args: {} })).error?.code, -32601)
  const read = () => call('dsh/sessions/read', { sessionId, limit: 10 })
  const old = await read()
  assert.equal(old.sessionId, sessionId)
  assert.ok(old.entries.some(x => x.type === 'user/message' && x.text.includes(marker)))
  assert.ok(old.entries.some(x => x.text.includes(ack)))
  await call('session/resume', { sessionId, cwd, mcpServers: [] })
  assert.equal((await call('session/prompt', { sessionId, prompt: [{ type: 'text', text: recall }] })).stopReason, 'end_turn')
  assert.ok(recalled)
  assert.ok((await read()).entries.some(x => x.text.includes(ok)))
  const ended = await fetch(base + '/acp', { method: 'DELETE', headers, signal: AbortSignal.timeout(4000) })
  assert.equal(ended.status, 204)
  console.log('PASS rc.2: host-owned workspace, anonymous denied, generic host control unavailable, same native session read and continued with prior turns')
} finally {
  abort.abort()
  await ctx?.fiber.dispose()
  await rm(temp, { recursive: true, force: true })
}
