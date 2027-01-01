import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { compareVersions, createVersionProbe, fetchLatestVersion, versionStatus } from '../lib/version-check.js'

const PACKAGE = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const CURRENT = PACKAGE.version
const PACKAGE_NAME = 'dsh-prompt-rewrite'
const REPOSITORY_URL = 'https://github.com/Stijnus/dsh-prompt-rewrite'
const VERSION_PATH = '/prompt-optimizer/version'
const NEXT = CURRENT.replace(/(\d+)$/, (patch) => String(Number(patch) + 1))
const PREVIOUS = CURRENT.replace(/(\d+)$/, (patch) => String(Math.max(0, Number(patch) - 1)))

// The Host half imports `oss-prompt-optimizer`, whose locked 1.13.1 graph
// needs the Cordis runtime. Build the same throwaway fixture as host.test.mjs
// (installed dependency tree plus a minimal Cordis shim) so this file tests
// the real route handlers under the lockfile CI installs, not only a dev
// node_modules that happens to carry the peer.
const ROOT = new URL('../', import.meta.url)
const CORDIS_SHIM = `export class Service {
  constructor(ctx, config) { this.ctx = ctx; this.config = config ?? {} }
}
export class Context {}
export default Service
`

let apply
let fixture

async function buildFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-prompt-optimizer-version-'))
  const modules = join(dir, 'node_modules')
  await cp(new URL('node_modules', ROOT), modules, { recursive: true })
  const cordisDir = join(modules, '@deepseek-ai', 'cordis')
  await rm(cordisDir, { recursive: true, force: true })
  await mkdir(cordisDir, { recursive: true })
  await writeFile(
    join(cordisDir, 'package.json'),
    JSON.stringify({ name: '@deepseek-ai/cordis', version: '0.0.0-test', type: 'module', main: 'index.js' }),
  )
  await writeFile(join(cordisDir, 'index.js'), CORDIS_SHIM)
  await cp(new URL('index.js', ROOT), join(dir, 'plugin.mjs'))
  await cp(new URL('lib', ROOT), join(dir, 'lib'), { recursive: true })
  await cp(new URL('package.json', ROOT), join(dir, 'package.json'))
  return dir
}

before(async () => {
  fixture = await buildFixture()
  const module = await import(pathToFileURL(join(fixture, 'plugin.mjs')).href)
  apply = module.apply
})
after(() => fixture === undefined ? undefined : rm(fixture, { recursive: true, force: true }))

test('compareVersions orders releases and prereleases', () => {
  assert.equal(compareVersions('0.2.11', '0.2.11'), 0)
  assert.equal(compareVersions('0.2.11', '0.2.12'), -1)
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1)
  assert.equal(compareVersions('0.2.11', '0.2.11-rc.1'), 1)
  assert.equal(compareVersions('0.2.11-alpha.2', '0.2.11-alpha.10'), -1)
  assert.equal(compareVersions('0.2.11-1', '0.2.11-alpha'), -1)
  assert.equal(compareVersions('not-a-version', '1.0.0'), null)
  assert.equal(versionStatus('0.2.11', '0.2.11'), 'up-to-date')
  assert.equal(versionStatus('0.2.11', '0.2.12'), 'update-available')
  assert.equal(versionStatus('0.2.12', '0.2.11'), 'ahead')
  assert.equal(versionStatus('nope', '0.2.11'), 'unknown')
})

test('fetchLatestVersion falls back across registries and encodes scoped names', async () => {
  const calls = []
  const result = await fetchLatestVersion('@scope/demo', {
    fetchImpl: async (url) => {
      calls.push(url)
      if (url.startsWith('https://registry.npmjs.org')) throw new Error('down')
      return Response.json({ version: '2.0.0' })
    },
  })
  assert.equal(result.status, 'ok')
  assert.equal(result.latest, '2.0.0')
  assert.equal(result.registry, 'https://registry.npmmirror.com')
  assert.deepEqual(calls, [
    'https://registry.npmjs.org/@scope%2Fdemo/latest',
    'https://registry.npmmirror.com/@scope%2Fdemo/latest',
  ])
})

test('the probe reports every check status and caches only successful reads', async () => {
  const response = (version, status = 200) => async () => new Response(JSON.stringify({ version }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
  const probe = (fetchImpl) => createVersionProbe({
    name: 'demo',
    current: '0.2.11',
    repository: 'https://github.com/example/demo',
    fetchImpl,
    now: () => 1000,
  })
  const current = await probe(response('0.2.11'))()
  assert.equal(current.status, 'up-to-date')
  assert.equal(current.checkedAt, 1000)
  assert.equal(current.releaseUrl, 'https://github.com/example/demo/releases/latest')

  const update = await probe(response('0.2.12'))()
  assert.equal(update.status, 'update-available')
  assert.equal(update.latest, '0.2.12')
  assert.equal(update.releaseUrl, 'https://github.com/example/demo/releases/tag/v0.2.12')

  const ahead = await probe(response('0.2.10'))()
  assert.equal(ahead.status, 'ahead')

  const unpublished = await probe(response('', 404))()
  assert.equal(unpublished.status, 'unpublished')
  assert.equal(unpublished.latest, null)

  const unreachable = await probe(async () => { throw new Error('offline') })()
  assert.equal(unreachable.status, 'unreachable')
  assert.equal(unreachable.latest, null)
})

test('the probe reuses a successful answer until the TTL ends and refresh bypasses it', async () => {
  let clock = 1000
  let calls = 0
  const probe = createVersionProbe({
    name: 'demo',
    current: '0.2.11',
    repository: 'https://github.com/example/demo',
    fetchImpl: async () => { calls += 1; return Response.json({ version: '0.2.12' }) },
    now: () => clock,
  })
  const first = await probe()
  assert.equal(calls, 1)
  clock += 60_000
  const cached = await probe()
  assert.equal(calls, 1)
  assert.equal(cached.checkedAt, first.checkedAt)
  const refreshed = await probe(true)
  assert.equal(calls, 2)
  assert.equal(refreshed.checkedAt, clock)
})

test('the probe retries after an error instead of caching it', async () => {
  let fail = true
  const probe = createVersionProbe({
    name: 'demo',
    current: '0.2.11',
    repository: 'https://github.com/example/demo',
    fetchImpl: async () => {
      if (fail) throw new Error('offline')
      return Response.json({ version: '0.2.11' })
    },
    now: () => 1000,
  })
  assert.equal((await probe()).status, 'unreachable')
  fail = false
  assert.equal((await probe()).status, 'up-to-date')
})

async function launch(t, { owner = true, reject = false } = {}) {
  const routes = new Map()
  const ctx = {
    connection: {
      admit: () => (reject
        ? { rejection: 401 }
        : { peer: { principal: { kind: owner ? 'owner' : 'guest' } } }),
    },
    effect: (register) => register(),
    webServer: { register: ({ path, handler }) => { routes.set(path, handler); return () => routes.delete(path) } },
  }
  apply(ctx, {})
  const server = createServer((request, response) => {
    const handler = routes.get(new URL(request.url, 'http://localhost').pathname)
    if (handler) return handler(request, response)
    response.writeHead(404).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  const base = `http://127.0.0.1:${server.address().port}`
  return { routes, request: (path, options) => fetch(`${base}${path}`, options) }
}

function registryStub(t, answer) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith('https://registry.npmjs.org') || url.startsWith('https://registry.npmmirror.com')) {
      calls.push(url)
      return answer(url)
    }
    return original(input, init)
  }
  t.after(() => { globalThis.fetch = original })
  return calls
}

test('version endpoint reports up to date and reuses the cached answer', async (t) => {
  const calls = registryStub(t, async () => Response.json({ version: CURRENT }))
  const { request, routes } = await launch(t)
  assert.ok(routes.has(VERSION_PATH), 'version route registered')
  const first = await request(VERSION_PATH)
  assert.equal(first.status, 200)
  const payload = await first.json()
  assert.equal(payload.name, PACKAGE_NAME)
  assert.equal(payload.current, CURRENT)
  assert.equal(payload.latest, CURRENT)
  assert.equal(payload.status, 'up-to-date')
  assert.equal(payload.registry, 'https://registry.npmjs.org')
  assert.equal(payload.npmUrl, `https://www.npmjs.com/package/${PACKAGE_NAME}`)
  assert.equal(typeof payload.checkedAt, 'number')
  const second = await (await request(VERSION_PATH)).json()
  assert.equal(second.checkedAt, payload.checkedAt)
  assert.equal(calls.length, 1)
  await request(`${VERSION_PATH}?refresh=1`)
  assert.equal(calls.length, 2)
})

test('version endpoint reports an available update with its release link', async (t) => {
  registryStub(t, async () => Response.json({ version: NEXT }))
  const { request } = await launch(t)
  const payload = await (await request(VERSION_PATH)).json()
  assert.equal(payload.status, 'update-available')
  assert.equal(payload.latest, NEXT)
  assert.equal(payload.releaseUrl, `${REPOSITORY_URL}/releases/tag/v${NEXT}`)
})

test('version endpoint reports a local copy ahead of npm', async (t) => {
  registryStub(t, async () => Response.json({ version: PREVIOUS }))
  const { request } = await launch(t)
  const payload = await (await request(VERSION_PATH)).json()
  assert.equal(payload.status, 'ahead')
  assert.equal(payload.current, CURRENT)
  assert.equal(payload.latest, PREVIOUS)
})

test('version endpoint reports a package that is not published', async (t) => {
  const notFound = registryStub(t, async () => new Response('', { status: 404 }))
  const payload = await (await (await launch(t)).request(VERSION_PATH)).json()
  assert.equal(payload.status, 'unpublished')
  assert.equal(payload.latest, null)
  assert.equal(notFound.length, 2)
})

test('version endpoint reports an unreachable registry', async (t) => {
  const calls = registryStub(t, async () => { throw new Error('offline') })
  const payload = await (await (await launch(t)).request(VERSION_PATH)).json()
  assert.equal(payload.status, 'unreachable')
  assert.equal(payload.latest, null)
  assert.equal(calls.length, 2)
})

test('version endpoint requires owner access and GET', async (t) => {
  registryStub(t, async () => Response.json({ version: CURRENT }))
  const guest = await launch(t, { owner: false })
  assert.equal((await guest.request(VERSION_PATH)).status, 403)
  const anonymous = await launch(t, { reject: true })
  assert.equal((await anonymous.request(VERSION_PATH)).status, 401)
  const owner = await launch(t)
  const post = await owner.request(VERSION_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(post.status, 405)
})

test('the probe re-reads the installed version on a cached registry answer', async () => {
  let current = '0.4.3'
  const probe = createVersionProbe({
    name: 'demo',
    current: () => current,
    fetchImpl: async () => Response.json({ version: '0.4.4' }),
    now: () => 1000,
  })
  const first = await probe()
  assert.equal(first.current, '0.4.3')
  assert.equal(first.status, 'update-available')
  current = '0.4.4'
  const second = await probe()
  assert.equal(second.current, '0.4.4')
  assert.equal(second.latest, '0.4.4')
  assert.equal(second.status, 'up-to-date')
  assert.equal(second.checkedAt, first.checkedAt)
})
