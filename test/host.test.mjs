/**
 * Integration test for the Host half.
 *
 * The Host half imports `oss-prompt-optimizer`, whose module graph expects the
 * Cordis runtime. The test builds a throwaway fixture: a copy of the installed
 * dependency tree plus a minimal `@deepseek-ai/cordis` shim, so the real route
 * handlers can be exercised without a Harness process.
 *
 * Covers: route registration, owner-only admission, request validation, session
 * route resolution, the reused rewrite engine producing the system prompt for
 * each output style, profile Config defaults, SSE framing, and error paths.
 */

import assert from 'node:assert/strict'
import test, { after, before } from 'node:test'
import { EventEmitter } from 'node:events'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = new URL('../', import.meta.url)

const OPTIMIZE = '/prompt-optimizer/optimize'
const DEFAULTS = '/prompt-optimizer/defaults'
const VERSION = '/prompt-optimizer/version'

const CORDIS_SHIM = `export class Service {
  constructor(ctx, config) { this.ctx = ctx; this.config = config ?? {} }
}
export class Context {}
export default Service
`

async function buildFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-prompt-optimizer-host-'))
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

function fakeRequest(body, method = 'POST') {
  const request = new EventEmitter()
  request.method = method
  request.headers = { 'content-type': 'application/json' }
  request.resume = () => {}
  setImmediate(() => {
    if (body !== undefined) request.emit('data', Buffer.from(JSON.stringify(body)))
    request.emit('end')
  })
  return request
}

function fakeResponse() {
  const response = new EventEmitter()
  response.headersSent = false
  response.writableEnded = false
  response.destroyed = false
  response.chunks = []
  response.status = null
  response.writeHead = (status, headers) => {
    response.status = status
    response.headersSent = true
    response.headers = headers
    return response
  }
  response.flushHeaders = () => {}
  response.write = (part) => {
    response.chunks.push(String(part))
    return true
  }
  response.end = (data) => {
    if (data !== undefined) response.chunks.push(String(data))
    response.writableEnded = true
  }
  return response
}

function eventsOf(response) {
  return response.chunks
    .join('')
    .split('\n\n')
    .filter((frame) => frame.includes('data:'))
    .map((frame) => JSON.parse(frame.slice(frame.indexOf('data:') + 5).trim()))
}

/** A plain answer that satisfies the plain-style contract. */
const PLAIN_OUTPUT = 'You are a senior release manager. Summarize the changelog into dated sections, '
  + 'keep the wording neutral, and list breaking changes first.'

/** A four-section answer that satisfies the sections-style contract. */
const SECTIONED_OUTPUT = [
  '## Role',
  'You are a senior release manager writing for external users.',
  '',
  '## Task',
  'Summarize the changelog into dated release notes.',
  '',
  '## Context',
  'The team ships weekly and publishes notes to the docs site.',
  '',
  '## Format',
  'Markdown, one heading per release, breaking changes first.',
].join('\n')

/** A three-label answer that satisfies the role-task-goal contract. */
const RTG_OUTPUT = [
  'Role: senior release manager writing for external users',
  'Task: summarize the changelog into dated release notes',
  'Goal: publish notes that call out breaking changes first',
].join('\n')

/** Split text into two deltas so streaming is exercised without extra events. */
function halves(text) {
  const at = Math.floor(text.length / 2)
  return [text.slice(0, at), text.slice(at)]
}

/** The answer a stub model gives for the style its meta-prompt asks for. */
function contractOutput(system) {
  if (system.includes('## Role')) return SECTIONED_OUTPUT
  if (system.includes('Role:, Task:, Goal:')) return RTG_OUTPUT
  return PLAIN_OUTPUT
}

/**
 * @param config - profile config passed to apply.
 * @param options - stub controls: `answers` (system, index) => text,
 *   `finish` (system, index) => FinishReason kind, or a stream factory.
 */
/** One throwaway tree for the whole file: the copy is the slow part, not the import. */
let fixture
before(async () => {
  fixture = await buildFixture()
})
after(() => fixture === undefined ? undefined : rm(fixture, { recursive: true, force: true }))

async function createHarness(config, options = {}) {
  const dir = fixture
  const module = await import(pathToFileURL(join(dir, 'plugin.mjs')).href)
  const calls = []
  const prepares = []
  const handlers = new Map()
  let systemSeen = ''
  let streamed = 0

  const ctx = {
    effect: (callback) => {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }) },
    sessions: {
      get: (id) =>
        id === 'sess-live'
          ? { requestHeader: () => ({ config: options.sessionRoute ?? { provider: 'deepseek-account', model: 'deepseek-flash' } }) }
          : undefined,
    },
    webServer: {
      register: ({ path, handler }) => {
        handlers.set(path, handler)
        return () => {}
      },
    },
    get: () => undefined,
    logger: { warn() {} },
      llm: {
      prepareCall: async (args) => {
        if (args.provider === 'gone') throw new Error('provider "gone" is not registered')
        prepares.push(args)
        return {
          config: { ...args },
          stream: (streamOptions) => {
            // Mirror the host's prepared-call contract: dispatch must carry the
            // exact config preparation resolved, temperature included.
            const same = ['provider', 'model', 'reasoningEffort', 'temperature', 'maxTokens']
              .every((key) => streamOptions[key] === args[key])
              && JSON.stringify(streamOptions.stop) === JSON.stringify(args.stop)
            if (!same) throw new Error('prepared LLM call config changed before adapter dispatch')
            const index = streamed
            streamed += 1
            systemSeen = streamOptions.system
            calls.push({ ...streamOptions })
            if (options.stream !== undefined) return options.stream(streamOptions, index)
            const text = options.answers !== undefined
              ? options.answers(streamOptions.system, index)
              : contractOutput(streamOptions.system)
            const kind = options.finish !== undefined ? options.finish(streamOptions.system, index) : 'stop'
            return (async function* () {
              for (const part of halves(text)) yield { type: 'text-delta', text: part }
              yield { type: 'finish', reason: { kind } }
            })()
          },
        }
      },
    },
  }

  module.apply(ctx, config)
  return {
    module,
    dir,
    ctx,
    calls,
    prepares,
    handlers,
    optimize: handlers.get(OPTIMIZE),
    defaults: handlers.get(DEFAULTS),
    version: handlers.get(VERSION),
    system: () => systemSeen,
  }
}

function optimizeOnce(h, body) {
  const response = fakeResponse()
  return h.optimize(fakeRequest(body), response).then(() => response)
}

test('exposes the bundle identity, Config schema and all three routes', async (t) => {
  const h = await createHarness()
  assert.equal(h.module.name, 'prompt-optimizer')
  assert.ok(h.module.inject.includes('llm'))
  assert.equal(typeof h.module.Config, 'function', 'Config schema export missing')
  assert.equal(h.optimize instanceof Function, true)
  assert.equal(h.defaults instanceof Function, true)
  assert.equal(h.version instanceof Function, true)
})

test('streams a rewritten prompt from a stub model', async (t) => {
  const h = await createHarness()

  const draft = 'summarize this changelog into release notes'
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft })

  const events = eventsOf(response)
  assert.deepEqual(
    events.map((event) => event.type),
    ['meta', 'delta', 'delta', 'done'],
  )
  assert.equal(events[0].provider, 'deepseek-account')
  assert.equal(events[0].model, 'deepseek-flash')
  assert.equal(events[0].language, 'en')
  assert.equal(events[0].outputStyle, 'plain')
  assert.equal(events[3].text, PLAIN_OUTPUT)

  assert.match(h.system(), new RegExp(draft.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.doesNotMatch(h.system(), /输出语言固定为/)
  assert.doesNotMatch(h.system(), /## Role/)
  assert.equal(h.prepares[0].maxTokens, 1600)
  // The rewrite is an auxiliary call: the engine's sampling temperature, a
  // declared purpose, and the Session it was spent on.
  assert.equal(h.calls[0].temperature, 0.2)
  assert.equal(h.calls[0].purpose, 'prompt-rewrite')
  assert.equal(h.calls[0].sessionId, 'sess-live')
  assert.equal(
    h.calls[0].messages[0].content[0].text,
    'Follow the instructions above and output only the optimized prompt.',
  )
})

test('dispatches exactly the prepared config so the host accepts the call', async (t) => {
  const h = await createHarness()

  await optimizeOnce(h, { sessionId: 'sess-live', draft: 'make this shorter' })

  // The host binds one resolved config to the prepared call and rejects any
  // drift at dispatch, temperature included.
  assert.equal(h.prepares[0].temperature, 0.2)
  assert.equal(h.calls[0].temperature, 0.2)
  assert.equal(h.calls[0].maxTokens, 1600)
})

test('detects a Chinese draft', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: '帮我写个请假条' })
  assert.equal(eventsOf(response)[0].language, 'zh')
})

test('a draft containing $ replacement patterns survives verbatim', async (t) => {
  const h = await createHarness()
  // The engine splices the draft in with String.replace, whose *string*
  // replacement reads `$&`, `$'` and `` $` `` as patterns: without escaping, the
  // first would inject the placeholder, the second would delete text, and the
  // third would duplicate the whole prompt prefix into the instruction.
  for (const draft of ['use $& in sed', "what does $' do in bash", 'what does $` do in bash']) {
    const response = await optimizeOnce(h, { sessionId: 'sess-live', draft })
    assert.equal(eventsOf(response)[0].type, 'meta')
    const system = h.system()
    assert.ok(system.includes(draft), `draft missing from the meta-prompt: ${draft}`)
    assert.ok(!system.includes('{{原始指令}}'), `placeholder leaked into the instruction: ${draft}`)
  }
})

test('sections style asks for the four headings', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, {
    sessionId: 'sess-live',
    draft: 'review the release notes',
    outputStyle: 'sections',
  })
  assert.equal(eventsOf(response)[0].outputStyle, 'sections')
  assert.match(h.system(), /## Role/)
  assert.match(h.system(), /## Context/)
})

test('role-task-goal style asks for the three labeled lines', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, {
    sessionId: 'sess-live',
    draft: 'review the release notes',
    outputStyle: 'role-task-goal',
  })
  assert.equal(eventsOf(response)[0].outputStyle, 'role-task-goal')
  assert.match(h.system(), /Role:, Task:, Goal:/)
  assert.doesNotMatch(h.system(), /## Role/)
})

test('an unknown style falls back to the profile default', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, {
    sessionId: 'sess-live',
    draft: 'review the release notes',
    outputStyle: 'nonsense',
  })
  assert.equal(eventsOf(response)[0].outputStyle, 'plain')
  assert.doesNotMatch(h.system(), /## Role/)
})

test('a Config default applies when the request omits the style', async (t) => {
  const h = await createHarness({ outputStyle: 'sections' })

  const defaultsResponse = fakeResponse()
  await h.defaults(fakeRequest(undefined, 'GET'), defaultsResponse)
  const defaults = JSON.parse(defaultsResponse.chunks.join(''))
  assert.equal(defaults.outputStyle, 'sections')
  assert.deepEqual(defaults.styles, ['plain', 'sections', 'role-task-goal'])

  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  assert.equal(eventsOf(response)[0].outputStyle, 'sections')
  assert.match(h.system(), /## Role/)
})

test('the defaults endpoint is owner-only', async (t) => {
  const h = await createHarness()
  h.ctx.connection.admit = () => ({ peer: { principal: { kind: 'guest' } } })
  const response = fakeResponse()
  await h.defaults(fakeRequest(undefined, 'GET'), response)
  assert.equal(response.status, 403)
})

test('rejects an empty draft', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: '   ' })
  assert.equal(response.status, 400)
})

test('reports a session that is no longer live', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, { sessionId: 'gone', draft: 'hello' })
  assert.equal(response.status, 200)
  assert.equal(JSON.parse(response.chunks.join('')).reason, 'session-not-live')
})

test('rejects a non-owner caller', async (t) => {
  const h = await createHarness()
  h.ctx.connection.admit = () => ({ peer: { principal: { kind: 'guest' } } })
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'hello' })
  assert.equal(response.status, 403)
})

test('uses the Peer WebServer admitted instead of calling connection.admit()', async (t) => {
  const h = await createHarness()
  // DSH 0.3 re-routes `connection.authentication` reads through the caller's
  // Context, so `connection.admit()` throws for a plugin that injects only
  // `connection`. A supplied Peer must make the old call unnecessary.
  h.ctx.connection.admit = () => {
    throw new Error('connection.admit() must not be called when WebServer supplies a Peer')
  }
  const response = fakeResponse()
  await h.optimize(
    fakeRequest({ sessionId: 'sess-live', draft: 'review the release notes' }),
    response,
    { principal: { kind: 'owner' } },
  )
  const events = eventsOf(response)
  assert.equal(response.status, 200)
  assert.equal(events.at(-1).type, 'done')
  assert.equal(events.at(-1).text, PLAIN_OUTPUT)
})

test('rejects a non-owner Peer supplied by WebServer', async (t) => {
  const h = await createHarness()
  h.ctx.connection.admit = () => {
    throw new Error('connection.admit() must not be called when WebServer supplies a Peer')
  }
  const response = fakeResponse()
  await h.optimize(
    fakeRequest({ sessionId: 'sess-live', draft: 'hello' }),
    response,
    { principal: { kind: 'guest' } },
  )
  assert.equal(response.status, 403)
})

test('the defaults endpoint accepts a WebServer-supplied owner Peer', async (t) => {
  const h = await createHarness({ outputStyle: 'sections' })
  h.ctx.connection.admit = () => {
    throw new Error('connection.admit() must not be called when WebServer supplies a Peer')
  }
  const response = fakeResponse()
  await h.defaults(fakeRequest(undefined, 'GET'), response, { principal: { kind: 'owner' } })
  assert.equal(response.status, 200)
  assert.equal(JSON.parse(response.chunks.join('')).outputStyle, 'sections')
})

test('retries once with a diagnosis when the answer misses the contract', async (t) => {
  const h = await createHarness(undefined, {
    answers: (_system, index) => (index === 0 ? '## Role\nToo short.' : SECTIONED_OUTPUT),
  })

  const response = await optimizeOnce(h, {
    sessionId: 'sess-live',
    draft: 'review the release notes',
    outputStyle: 'sections',
  })
  const events = eventsOf(response)
  assert.deepEqual(events.map((event) => event.type), ['meta', 'delta', 'delta', 'reset', 'delta', 'delta', 'done'])
  assert.equal(events.at(-1).text, SECTIONED_OUTPUT)
  assert.equal(h.calls.length, 2, 'the defective answer must be retried exactly once')
  assert.match(h.calls[1].system, /missing one or more required sections/i)
})

test('a truncated answer gets one larger output budget instead of being offered', async (t) => {
  const h = await createHarness(undefined, {
    finish: (_system, index) => (index === 0 ? 'max-tokens' : 'stop'),
  })

  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  const events = eventsOf(response)
  assert.deepEqual(events.map((event) => event.type), ['meta', 'delta', 'delta', 'reset', 'delta', 'delta', 'done'])
  assert.deepEqual(h.prepares.map((prepare) => prepare.maxTokens), [1600, 3200])
})

test('a rewrite that keeps truncating fails instead of returning a cut-off prompt', async (t) => {
  const h = await createHarness(undefined, { finish: () => 'max-tokens' })

  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  const events = eventsOf(response)
  assert.equal(events.at(-1).type, 'error')
  assert.equal(events.at(-1).reason, 'truncated')
})

test('a deadline reports a timeout instead of ending the stream silently', async (t) => {
  const h = await createHarness({ timeoutMs: 100 }, {
    stream: (options) => (async function* () {
      await new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    })(),
  })

  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  const events = eventsOf(response)
  assert.equal(events.at(-1).type, 'error')
  assert.equal(events.at(-1).reason, 'timeout')
})

test('a closed tab ends the stream without a terminal event', async (t) => {
  const gate = Promise.withResolvers()
  const h = await createHarness(undefined, {
    stream: () => (async function* () {
      yield { type: 'text-delta', text: 'partial answer' }
      await gate.promise
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  })

  const response = fakeResponse()
  const settled = h.optimize(fakeRequest({ sessionId: 'sess-live', draft: 'review' }), response)
  await new Promise((resolve) => setTimeout(resolve, 20))
  response.emit('close')
  gate.resolve()
  await settled

  assert.deepEqual(eventsOf(response).map((event) => event.type), ['meta', 'delta'])
})

test('a newer request for the same session supersedes the older one', async (t) => {
  const h = await createHarness(undefined, {
    stream: (options, index) => (async function* () {
      if (index === 0) {
        await new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      }
      for (const part of halves(PLAIN_OUTPUT)) yield { type: 'text-delta', text: part }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  })

  const first = fakeResponse()
  const second = fakeResponse()
  const body = { sessionId: 'sess-live', draft: 'review the release notes' }
  const firstRun = h.optimize(fakeRequest(body), first)
  await new Promise((resolve) => setTimeout(resolve, 20))
  const secondRun = h.optimize(fakeRequest(body), second)
  await Promise.all([firstRun, secondRun])

  assert.deepEqual(eventsOf(first).map((event) => event.type), ['meta', 'error'])
  assert.equal(eventsOf(first).at(-1).reason, 'superseded')
  assert.equal(eventsOf(second).at(-1).type, 'done')
})

test('the composer route wins when the adapter accepts it, and falls back when it does not', async (t) => {
  const h = await createHarness()

  const accepted = await optimizeOnce(h, {
    sessionId: 'sess-live',
    draft: 'review the release notes',
    route: { provider: 'ollama', model: 'local-big' },
  })
  assert.equal(eventsOf(accepted)[0].provider, 'ollama')

  const stale = await optimizeOnce(h, {
    sessionId: 'sess-live',
    draft: 'review the release notes',
    route: { provider: 'gone', model: 'missing' },
  })
  assert.equal(eventsOf(stale)[0].provider, 'deepseek-account')
})

test('refuses an over-long draft instead of rewriting a prefix', async (t) => {
  const h = await createHarness()
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'x'.repeat(6001) })
  assert.equal(response.status, 400)
  assert.equal(JSON.parse(response.chunks.join('')).reason, 'draft-too-long')
})


test('a session route its adapter cannot prepare reports the adapter message', async () => {
  const h = await createHarness(undefined, { sessionRoute: { provider: 'gone', model: 'missing' } })
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  assert.equal(response.status, 200)
  assert.match(JSON.parse(response.chunks.join('')).reason, /not registered/)
})

test('strips one wrapping code fence before offering the answer', async (t) => {
  const h = await createHarness(undefined, { answers: () => '```markdown\n' + PLAIN_OUTPUT + '\n```' })
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  assert.equal(eventsOf(response).at(-1).text, PLAIN_OUTPUT)
})

test('strips a leading "here is the prompt" line', async (t) => {
  const h = await createHarness(undefined, { answers: () => 'Here is the optimized prompt:\n\n' + PLAIN_OUTPUT })
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  assert.equal(eventsOf(response).at(-1).text, PLAIN_OUTPUT)
})

test('an empty answer fails as empty-output rather than a blank prompt', async (t) => {
  const h = await createHarness(undefined, { answers: () => '   ' })
  const response = await optimizeOnce(h, { sessionId: 'sess-live', draft: 'review the release notes' })
  const last = eventsOf(response).at(-1)
  assert.equal(last.type, 'error')
  assert.equal(last.reason, 'empty-output')
})
