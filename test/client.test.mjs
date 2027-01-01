/**
 * Render tests for the browser half.
 *
 * The Client artifact is a plain `window.__ModuleLoader__.load()` module, so it
 * is evaluated in a `vm` sandbox with a mocked `require('react')` and then
 * rendered by calling the registered slot components directly. This checks the
 * parts a type checker would normally cover for a compiled plugin: module
 * identity, slot registrations, host dock geometry, the style preference row,
 * and every state transition.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const CLIENT_PATH = fileURLToPath(new URL('../client.js', import.meta.url))
const STYLE_KEY = 'dsh-prompt-optimizer.outputStyle'

async function loadDefinition(seed = [], fetchOverride) {
  const source = await readFile(CLIENT_PATH, 'utf8')
  const storage = new Map(seed)
  let definition
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: (value) => {
          definition = value
        },
      },
      localStorage: {
        getItem: (key) => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: (key) => storage.delete(key),
      },
    },
    document: {
      addEventListener() {},
      removeEventListener() {},
      createElement: () => ({ remove() {}, textContent: '' }),
      head: { appendChild() {} },
      activeElement: null,
    },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: fetchOverride ?? (async () => {
      throw new Error('fetch must not run in a render test')
    }),
    AbortController,
    TextDecoder,
    JSON,
    console,
    setTimeout,
    clearTimeout,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(definition, 'module did not call window.__ModuleLoader__.load')
  return { definition, storage, sandbox }
}

const IDLE = {
  open: false,
  status: 'idle',
  live: '',
  result: '',
  error: '',
  sessionId: null,
  provider: '',
  model: '',
  outputStyle: '',
  backup: null,
}

async function createHarness(seed = [], fetchOverride) {
  const { definition, storage, sandbox } = await loadDefinition(seed, fetchOverride)
  const holder = { state: IDLE }
  const dicts = {}
  const allDicts = {}
  const registrations = []

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: null }),
    useSyncExternalStore: (_subscribe, getSnapshot) => fetchOverride ? getSnapshot() : holder.state,
  }

  const ReactDOM = {
    createPortal: (children, container) => ({ type: 'portal', props: {}, children, container }),
  }
  const mod = definition.factory((id) => {
    if (id === 'react') return React
    if (id === 'react-dom') return ReactDOM
    assert.fail(`unexpected require(${id})`)
  })

  const ctx = {
    effect: (callback) => {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: {
      bind: (ns) => (key, vars) => {
        let out = (dicts[ns] ?? {})[key] ?? key
        if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v))
        return out
      },
      register: (ns, tables) => {
        dicts[ns] = tables.en
        allDicts[ns] = tables
        return () => {}
      },
    },
    slots: {
      inject: (_slot, callback) => {
        callback()
        return () => {}
      },
      register: (options, component) => {
        registrations.push({ ...options, component })
        return () => {}
      },
    },
  }

  mod.apply(ctx)

  const bySlot = (slot) => registrations.find((entry) => entry.name === slot)
  return {
    definition,
    dict: dicts['dsh-prompt-rewrite'],
    dicts: allDicts['dsh-prompt-rewrite'],
    registrations,
    storage,
    sandbox,
    setState: (next) => {
      holder.state = next
    },
    Dock: bySlot('conversation.input.dock')?.component,
    Button: bySlot('conversation.input.right')?.component,
    Settings: bySlot('settings.general.item')?.component,
    BundleConfig: bySlot('plugins.bundle.config')?.component,
    BundleSettings: bySlot('plugins.bundle.settings')?.component,
  }
}

const text = (node) => {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return (node.children ?? []).map(text).join('')
}

const nodes = (node, acc = []) => {
  if (node === null || node === undefined || typeof node !== 'object') return acc
  if (Array.isArray(node)) {
    for (const child of node) nodes(child, acc)
    return acc
  }
  acc.push(node)
  for (const child of node.children ?? []) nodes(child, acc)
  return acc
}

const buttons = (tree) => nodes(tree).filter((node) => node.type === 'button')
const selects = (tree) => nodes(tree).filter((node) => node.type === 'select')

const composer = (overrides = {}) => ({
  draft: 'my draft',
  phase: 'plain',
  occurrences: [],
  ...overrides,
})

const slotProps = (sessionId = 'sess-a', state = composer()) => ({
  sessionId,
  useInput: (selector) => selector(state),
  useProjection: () => undefined,
  inputActions: { setDraft() {}, captureInsertion() {}, insertText() {} },
})

test('module identity, injection and registrations', async () => {
  const h = await createHarness()
  assert.equal(h.definition.id, 'dsh-prompt-rewrite')
  assert.deepEqual(h.registrations.map((r) => r.name).sort(), [
    'conversation.input.dock',
    'conversation.input.right',
    'plugins.bundle.config',
    'plugins.bundle.settings',
    'settings.general.item',
  ])
  for (const reg of h.registrations) {
    if (reg.name === 'plugins.bundle.config') continue
    if (reg.name === 'plugins.bundle.settings') {
      assert.equal(reg.id, 'prompt-rewrite-version')
      assert.equal(reg.order, 60)
      continue
    }
    assert.equal(reg.id, 'prompt-rewrite')
    assert.ok(Number.isInteger(reg.order))
  }
  assert.equal(
    h.registrations.find((r) => r.name === 'plugins.bundle.config').key,
    'dsh-prompt-rewrite',
    'bundle config uses the exact package name',
  )
  assert.ok(!h.registrations.some((r) => r.name === 'shell.overlay'), 'no timed star popup registers on the shell overlay')
  assert.ok(h.dict, 'locale dictionary registered')
})

test('bundle config slot reuses the Prompt style row and offers a summary', async () => {
  const h = await createHarness()
  assert.equal(text(h.BundleConfig({ view: 'summary' })), h.dict.summary)
  const page = h.BundleConfig({ view: 'page' })
  assert.equal(page.type, h.Settings, 'bundle config reuses the existing Prompt style component')
  assert.equal(text(h.Settings()).includes(h.dict.versionTitle), false, 'no version card in the main column')
  assert.equal(h.BundleSettings({ subject: { kind: 'bundle', pkg: { name: 'other-plugin' } } }), null)
})

test('dock is hidden while idle and for another session', async () => {
  const h = await createHarness()
  assert.equal(h.Dock(slotProps()), null)
  h.setState({ ...IDLE, open: true, status: 'done', sessionId: 'sess-a', result: 'X', live: 'X' })
  assert.equal(h.Dock(slotProps('sess-other')), null)
  assert.notEqual(h.Dock(slotProps('sess-a')), null)
})

test('loading shows the progress status', async () => {
  const h = await createHarness()
  h.setState({ ...IDLE, open: true, status: 'loading', sessionId: 'sess-a' })
  assert.match(text(h.Dock(slotProps())), new RegExp(h.dict.panelAnalyzing))
})

test('result state offers Use, Copy and Close, and names the style', async () => {
  const h = await createHarness()
  h.setState({
    ...IDLE,
    open: true,
    status: 'done',
    sessionId: 'sess-a',
    result: 'OPT',
    live: 'OPT',
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    outputStyle: 'sections',
  })
  const tree = h.Dock(slotProps())
  assert.deepEqual(
    buttons(tree).map(text),
    [h.dict.panelUse, h.dict.panelCopy, h.dict.panelClose],
  )
  const header = text(tree)
  assert.ok(header.includes('deepseek-account / deepseek-flash'), 'model badge missing')
  assert.ok(header.includes(h.dict.styleSectionsShort), 'style missing from the badge')
})

test('applied state makes Undo primary and announces the change', async () => {
  const h = await createHarness()
  h.setState({
    ...IDLE,
    open: true,
    status: 'done',
    sessionId: 'sess-a',
    result: 'OPT',
    live: 'OPT',
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    backup: 'my draft',
  })
  const tree = h.Dock(slotProps())
  assert.deepEqual(
    buttons(tree).map(text),
    [h.dict.panelUndo, h.dict.panelCopy, h.dict.panelClose],
  )
  assert.equal(buttons(tree)[0].props.style.background, 'var(--dsw-alias-brand-primary)')
  const live = nodes(tree).filter((node) => node.props?.['aria-live'] === 'polite')
  assert.equal(live.length, 1)
  assert.equal(text(live[0]), h.dict.panelApplied)
})

test('dock adopts the host composer column geometry', async () => {
  const h = await createHarness()
  h.setState({ ...IDLE, open: true, status: 'done', sessionId: 'sess-a', result: 'OPT', live: 'OPT' })
  const tree = h.Dock(slotProps())
  assert.equal(tree.props.style.maxWidth, 'var(--dsh-chat-content-width, 920px)')
  assert.equal(tree.props.style.width, '100%')
  assert.match(String(tree.props.style.margin), /--dsh-composer-stack-gap/)
  const surface = tree.children[0]
  assert.equal(surface.props.style.borderBottom, 'none')
  assert.match(String(surface.props.style.borderRadius), /0 0$/)
})

test('error state renders an alert with the reason', async () => {
  const h = await createHarness()
  h.setState({ ...IDLE, open: true, status: 'error', sessionId: 'sess-a', error: 'boom' })
  const alerts = nodes(h.Dock(slotProps())).filter((node) => node.props?.role === 'alert')
  assert.equal(alerts.length, 1)
  assert.equal(text(alerts[0]), h.dict.panelError.replace('{reason}', 'boom'))
})

test('composer control reflects draft and busy state', async () => {
  const h = await createHarness()
  const empty = h.Button({ ...slotProps(), useInput: (selector) => selector({ draft: '   ' }) })
  assert.equal(buttons(empty)[0].props.disabled, true)
  assert.equal(buttons(h.Button(slotProps()))[0].props.disabled, false)
  h.setState({ ...IDLE, status: 'loading', sessionId: 'sess-a' })
  assert.equal(buttons(h.Button(slotProps()))[0].props.disabled, true)
})

test('style setting renders all three styles and persists the choice', async () => {
  const h = await createHarness()
  const tree = h.Settings()
  const select = selects(tree)[0]
  assert.ok(select, 'settings row has no select')
  assert.deepEqual(
    select.children.map((option) => option.props.value),
    ['', 'plain', 'sections', 'role-task-goal'],
  )
  assert.deepEqual(
    select.children.map(text),
    [
      h.dict.styleRowDefault.replace('{style}', h.dict.stylePlain),
      h.dict.stylePlain,
      h.dict.styleSections,
      h.dict.styleRoleTaskGoal,
    ],
  )
  assert.equal(select.props.value, '', 'starts on the profile default, not a browser override')
  assert.equal(select.props['aria-label'], h.dict.styleRowTitle)
  assert.equal(select.props['aria-describedby'], 'dsh-prompt-rewrite-style-description')
  assert.ok(text(tree).includes(h.dict.styleRowTitle), 'row label missing')

  select.props.onChange({ target: { value: 'role-task-goal' } })
  assert.equal(h.storage.get(STYLE_KEY), 'role-task-goal')

  // Choosing the profile default clears the override again.
  select.props.onChange({ target: { value: '' } })
  assert.equal(h.storage.has(STYLE_KEY), false)
})

test('style setting starts from a stored override', async () => {
  const h = await createHarness([[STYLE_KEY, 'sections']])
  assert.equal(selects(h.Settings())[0].props.value, 'sections')
})

test('an invalid stored value is ignored', async () => {
  const h = await createHarness([[STYLE_KEY, 'nonsense']])
  assert.equal(selects(h.Settings())[0].props.value, '', 'an invalid override falls back to the profile default')
})

const flush = () => new Promise((resolve) => setImmediate(resolve))
/** The Host's streaming shape: one `data:` frame per event, SSE content type. */
const streamResponse = (...events) => new Response(
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
)
/** The Host's pre-flight failure shape: JSON `{reason}` under a 4xx or a 200. */
const reasonResponse = (reason, status = 200) => new Response(JSON.stringify({ reason }), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
})
/** Expected alert text; split/join so a `$` in the detail is not a pattern. */
const withReason = (dict, detail) => dict.panelError.split('{reason}').join(detail)

test('an interrupted stream cannot replace the draft', async () => {
  const h = await createHarness([], async () => streamResponse({ type: 'delta', text: 'partial' }))
  const props = slotProps()
  let writes = 0
  props.inputActions.setDraft = () => { writes++ }
  h.Button(props).props.onClick()
  await flush()
  const tree = h.Dock(props)
  assert.ok(text(tree).includes(h.dict.reasonUnfinished), 'unfinished reason not surfaced')
  const use = buttons(tree).find((b) => text(b) === h.dict.panelUse)
  assert.equal(use.props.disabled, true)
  use.props.onClick()
  assert.equal(writes, 0)
})

test('a 200 JSON reason is surfaced instead of empty-output', async () => {
  const h = await createHarness([], async () => reasonResponse('session-not-live'))
  const props = slotProps()
  h.Button(props).props.onClick()
  await flush()
  const tree = h.Dock(props)
  const alert = nodes(tree).filter((node) => node.props?.role === 'alert')[0]
  assert.ok(alert, 'no alert rendered')
  assert.equal(text(alert), withReason(h.dict, h.dict.reasonSessionNotLive))
  assert.ok(!text(tree).includes('empty-output'), 'raw reason leaked as empty-output')
})

test('a 4xx JSON reason is surfaced instead of the bare status', async () => {
  const h = await createHarness([], async () => reasonResponse('forbidden', 403))
  const props = slotProps()
  h.Button(props).props.onClick()
  await flush()
  const alert = nodes(h.Dock(props)).filter((node) => node.props?.role === 'alert')[0]
  assert.equal(text(alert), withReason(h.dict, h.dict.reasonForbidden))
})

test('an unknown provider reason passes through, and $ patterns render literally', async () => {
  const reason = 'provider said $& and $\' are reserved'
  const h = await createHarness([], async () => new Response(
    JSON.stringify({ reason }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  ))
  const props = slotProps()
  h.Button(props).props.onClick()
  await flush()
  const alert = nodes(h.Dock(props)).filter((node) => node.props?.role === 'alert')[0]
  assert.equal(text(alert), withReason(h.dict, reason))
})

test('a cancelled request cannot reset its replacement, and Use/Undo preserves the draft', async () => {
  const pending = []
  const h = await createHarness([], () => new Promise((resolve, reject) => pending.push({ resolve, reject })))
  const props = slotProps()
  let draft = 'original draft'
  props.useInput = (select) => select({ draft })
  props.inputActions.setDraft = (value) => { draft = value }
  h.Button(props).props.onClick()
  h.Button({ ...props, sessionId: 'sess-b' }).props.onClick()
  pending[0].reject(new Error('aborted'))
  await flush()
  const current = { ...props, sessionId: 'sess-b' }
  assert.match(text(h.Dock(current)), new RegExp(h.dict.panelAnalyzing))
  pending[1].resolve(streamResponse({ type: 'done', text: 'rewritten' }))
  await flush()
  buttons(h.Dock(current)).find((b) => text(b) === h.dict.panelUse).props.onClick()
  assert.equal(draft, 'rewritten')
  buttons(h.Dock(current)).find((b) => text(b) === h.dict.panelUndo).props.onClick()
  assert.equal(draft, 'original draft')
})


test('an over-long draft is refused locally instead of being truncated', async () => {
  let fetched = false
  const h = await createHarness([], async () => {
    fetched = true
    return streamResponse({ type: 'done', text: 'never' })
  })
  const props = slotProps('sess-a', composer({ draft: 'x'.repeat(6001) }))
  h.Button(props).props.onClick()
  await flush()
  assert.equal(fetched, false, 'an over-long draft must not reach the Host')
  const alert = nodes(h.Dock(props)).filter((node) => node.props?.role === 'alert')[0]
  assert.equal(text(alert), withReason(h.dict, h.dict.reasonDraftTooLong))
})

test('the composer route travels with the request', async () => {
  let sent
  const h = await createHarness([], async (_url, init) => {
    sent = JSON.parse(init.body)
    return streamResponse({ type: 'done', text: 'OPT' })
  })
  const props = {
    ...slotProps(),
    useProjection: (key) => (key === 'modelSelection' ? { next: { provider: 'ollama', model: 'local-big' }, lastUsed: null } : undefined),
  }
  h.Button(props).props.onClick()
  await flush()
  assert.deepEqual(sent.route, { provider: 'ollama', model: 'local-big' })
})

test('a retried attempt replaces the streamed text instead of appending to it', async () => {
  const h = await createHarness([], async () => streamResponse(
    { type: 'delta', text: 'first attempt' },
    { type: 'reset' },
    { type: 'delta', text: 'second attempt' },
    { type: 'done', text: 'second attempt' },
  ))
  const props = slotProps()
  h.Button(props).props.onClick()
  await flush()
  const tree = h.Dock(props)
  assert.ok(!text(tree).includes('first attempt'), 'the discarded attempt leaked into the panel')
  assert.ok(text(tree).includes('second attempt'))
})

test('a draft with reference chips warns that applying flattens them', async () => {
  const h = await createHarness()
  h.setState({ ...IDLE, open: true, status: 'done', sessionId: 'sess-a', result: 'OPT', live: 'OPT' })
  const tree = h.Dock(slotProps('sess-a', composer({ occurrences: [{}, {}] })))
  assert.ok(text(tree).includes(h.dict.panelReferences.split('{count}').join('2')), 'reference warning missing')
})

test('Use waits for an idle composer', async () => {
  const h = await createHarness()
  h.setState({ ...IDLE, open: true, status: 'done', sessionId: 'sess-a', result: 'OPT', live: 'OPT' })
  const tree = h.Dock(slotProps('sess-a', composer({ phase: 'sending' })))
  const use = buttons(tree).find((button) => text(button) === h.dict.panelUse)
  assert.equal(use.props.disabled, true)
  assert.equal(use.props.title, h.dict.panelBusy)
})

test('applying without a draft editor reports it instead of claiming success', async () => {
  const h = await createHarness([], async () => streamResponse({ type: 'done', text: 'OPT' }))
  const props = slotProps()
  props.inputActions = {}
  h.Button(props).props.onClick()
  await flush()
  const use = buttons(h.Dock(props)).find((button) => text(button) === h.dict.panelUse)
  assert.equal(use.props.disabled, false)
  use.props.onClick()
  const alert = nodes(h.Dock(props)).filter((node) => node.props?.role === 'alert')[0]
  assert.equal(text(alert), withReason(h.dict, h.dict.reasonNoEditor))
})

test('the finished rewrite is announced once', async () => {
  const h = await createHarness()
  h.setState({ ...IDLE, open: true, status: 'done', sessionId: 'sess-a', result: 'OPT', live: 'OPT' })
  const live = nodes(h.Dock(slotProps())).filter((node) => node.props?.['aria-live'] === 'polite')
  assert.equal(live.length, 1)
  assert.equal(text(live[0]), h.dict.announceReady)
})


test('both locale dictionaries carry exactly the same keys', async () => {
  const h = await createHarness()
  assert.ok(h.dicts, 'dictionary tables not captured')
  assert.deepEqual(Object.keys(h.dicts.zh).sort(), Object.keys(h.dicts.en).sort())
})

test('every literal translate key exists in the dictionary', async () => {
  const h = await createHarness()
  const source = await readFile(CLIENT_PATH, 'utf8')
  const used = new Set([...source.matchAll(/\bt\('([A-Za-z]+)'/g)].map((match) => match[1]))
  assert.ok(used.size > 20, 'no translate keys found')
  const missing = [...used].filter((key) => h.dict[key] === undefined)
  assert.deepEqual(missing, [], 'translate keys missing from the dictionary')
})

test('a composer whose slot kit lacks the model projection still rewrites', async () => {
  let sent
  const h = await createHarness([], async (_url, init) => {
    sent = JSON.parse(init.body)
    return streamResponse({ type: 'done', text: 'OPT' })
  })
  const props = slotProps()
  delete props.useProjection
  h.Button(props).props.onClick()
  await flush()
  assert.equal(sent.route, undefined, 'no route is sent when the kit cannot offer one')
  assert.equal(eventsOfDone(h, props), 'OPT')
})

/** The completed text the panel shows, read after the stream settles. */
function eventsOfDone(h, props) {
  const pre = nodes(h.Dock(props)).find((node) => node.type === 'pre')
  return pre === undefined ? '' : text(pre)
}
