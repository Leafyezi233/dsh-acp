import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
test('consumer package cannot install a second copy of DSH core', () => {
  for (const field of ['dependencies', 'optionalDependencies']) {
    assert.deepEqual(Object.keys(manifest[field] ?? {}).filter(name => name.startsWith('@deepseek-ai/')), [],
      `Host packages must not appear in ${field}`)
  }
  assert.deepEqual(manifest.bundledDependencies ?? manifest.bundleDependencies ?? [], [])
  const peers = Object.keys(manifest.peerDependencies ?? {})
  assert.ok(peers.includes('@deepseek-ai/dsh-agent'))
  for (const name of peers) {
    assert.equal(manifest.peerDependenciesMeta?.[name]?.optional, true, `${name} must not be auto-installed`)
    assert.ok(manifest.devDependencies?.[name], `${name} still needs local types for development`)
  }
})
