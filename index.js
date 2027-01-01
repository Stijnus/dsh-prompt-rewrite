/**
 * Host half of the Prompt Rewrite plugin.
 *
 * Three same-origin endpoints serve the composer, its settings row, and the
 * My Plugins version card:
 * - `POST /prompt-optimizer/optimize` streams `meta`, `reset`, `delta`, `done`, `error`.
 * - `GET  /prompt-optimizer/defaults` reports the profile-configured style.
 * - `GET  /prompt-optimizer/version` reports the latest npm release beside the
 *   running version for a locally linked copy.
 *
 * `outputStyle` selects the shape the engine emits: `plain` (heading-free
 * paragraphs), `sections` (## Role / ## Task / ## Context / ## Format) or
 * `role-task-goal` (Role: / Task: / Goal: lines). It is a profile-level `Config`
 * default, overridable per request by the Client's General settings row.
 *
 * The rewrite itself is not re-implemented here: the system prompt comes from
 * the `oss-prompt-optimizer` package, whose `buildOptimizePrompt()` builds the
 * Role/Task/Context/Format meta-prompt and `detectLanguage()` picks the meta-prompt
 * language. This plugin wires that engine to the composer, validates the answer
 * against the same output contract the engine enforces (retrying once with a
 * diagnosis), and streams it back; nothing is written to the Session, and the
 * user's draft is never modified by the Host.
 */

import z from '@deepseek-ai/schemastery'
import { readFileSync } from 'node:fs'
import { createVersionProbe } from './lib/version-check.js'
import {
  buildOptimizePrompt,
  detectLanguage,
  hasAllSections,
  hasSubstantialContent,
  hasValidSections,
  INCOMPLETE_SECTIONS_MESSAGE,
  plainHeadingsMessage,
  REQUIRED_SECTIONS,
  thinOutputMessage,
  thinSectionsMessage,
} from 'oss-prompt-optimizer'

export const name = 'prompt-optimizer'

export const inject = ['connection', 'llm', 'sessions', 'webServer']

/** Package identity used by the version check. */
const PACKAGE_NAME = 'dsh-prompt-rewrite'

/** Repository linked from the version card's release link. */
const REPOSITORY_URL = 'https://github.com/Stijnus/dsh-prompt-rewrite'

/** Read the running package version for the version endpoint. */
const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

/** Read the installed manifest on each request so a linked bump shows at once. */
function currentVersion() {
  try {
    const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
    if (typeof version === 'string' && version !== '') return version
  } catch {
    // A missing or unreadable manifest leaves the loaded version.
  }
  return packageJson.version
}

/**
 * Profile-level defaults for the rewrite shape and the whole-call deadline.
 * Override them in `cordis.patch.yml`:
 *
 * ```yaml
 * - id: prompt-optimizer
 *   name: 'dsh-prompt-rewrite'
 *   config:
 *     outputStyle: sections
 *     timeoutMs: 120000
 * ```
 */
export const Config = z.object({
  outputStyle: z.union(['plain', 'sections', 'role-task-goal']).default('plain'),
  /** Whole-call deadline, covering every retry attempt. */
  timeoutMs: z.natural().min(100).max(600_000).default(90_000),
})

/** Output shapes accepted by `buildOptimizePrompt()`. */
const STYLES = ['plain', 'sections', 'role-task-goal']

/** Fallback when neither the profile config nor the request names a style. */
const DEFAULT_STYLE = 'plain'

/** Same-origin streaming endpoint the Client half posts to. */
const ENDPOINT = '/prompt-optimizer/optimize'

/** Same-origin endpoint the settings row reads its effective default from. */
const DEFAULTS_ENDPOINT = '/prompt-optimizer/defaults'

/** Same-origin endpoint the plugin page's rail card reads its version status from. */
const VERSION_ENDPOINT = '/prompt-optimizer/version'

/** Request bound: one draft per call, matching the Client's own bound. */
const MAX_BODY_BYTES = 64 * 1024

/** The rewrite target; the Client bounds it too and refuses longer drafts. */
const MAX_DRAFT_CHARS = 6_000

/** Output budget for one rewrite attempt. */
const MAX_OUTPUT_TOKENS = 1_600

/** Ceiling for the one automatic output-budget expansion. */
const MAX_OUTPUT_TOKENS_CAP = 4_000

/** Whole-call deadline when the profile names none. */
const TIMEOUT_MS = 90_000

/** One validation retry: attempt 0, then one attempt carrying the diagnosis. */
const MAX_ATTEMPTS = 2

/** Content floor for the output-contract checks, matching the engine's `minSectionChars`. */
const MIN_OUTPUT_CHARS = 10

/** Sampling temperature for a rewrite; the engine's own default. */
const TEMPERATURE = 0.2

/**
 * A short line a model puts before the answer instead of only the prompt. Only
 * whole-line, recognisably framing text is stripped; anything else is kept so a
 * legitimate opening sentence is never eaten.
 */
const LEADING_PROSE = /^(?:here (?:is|'s) (?:the|your) (?:optimized|rewritten|improved) prompt|(?:the )?(?:optimized|rewritten|improved) prompt|以下是(?:优化|改写)(?:后)?的?提示词|(?:优化|改写)(?:后)?的提示词)[:：]?$/i

/**
 * Closing instruction of the user turn. The draft itself is already embedded in
 * the meta-prompt by `buildOptimizePrompt()`, so the user turn only restates the
 * output contract — exactly what the upstream service sends.
 */
const USER_TURN = {
  zh: '请严格按上述要求，只输出优化后的提示词。',
  en: 'Follow the instructions above and output only the optimized prompt.',
}

/**
 * Register the rewrite and defaults endpoints.
 * @param ctx - context exposing llm, sessions, connection, and the web server.
 * @param config - validated `Config` row (plain values, or refs for the
 *   service-class form; both shapes are accepted).
 */
export function apply(ctx, config) {
  const defaults = {
    outputStyle: styleOf(config?.outputStyle) ?? DEFAULT_STYLE,
    timeoutMs: positiveOf(config?.timeoutMs) ?? TIMEOUT_MS,
  }
  /** One live rewrite per Session: a newer request supersedes the older one. */
  const active = new Map()

  ctx.effect(() => () => {
    for (const controller of active.values()) controller.abort()
    active.clear()
  })

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: ENDPOINT,
      handler: (request, response, peer) => serve(ctx, defaults, active, request, response, peer),
    }),
  )

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: DEFAULTS_ENDPOINT,
      handler: (request, response, peer) => serveDefaults(ctx, defaults, request, response, peer),
    }),
  )

  const versionProbe = createVersionProbe({
    name: PACKAGE_NAME,
    current: currentVersion,
    repository: REPOSITORY_URL,
  })
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: VERSION_ENDPOINT,
      handler: (request, response, peer) => serveVersion(ctx, versionProbe, request, response, peer),
    }),
  )
}

/** Read a style string from a plain config value or a schemastery ref. */
function styleOf(value) {
  const raw = typeof value === 'string' ? value : typeof value?.get === 'function' ? value.get() : undefined
  return typeof raw === 'string' && STYLES.includes(raw) ? raw : undefined
}

/** Read a positive integer from a plain config value or a schemastery ref. */
function positiveOf(value) {
  const raw = typeof value === 'number' ? value : typeof value?.get === 'function' ? value.get() : undefined
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 100 ? raw : undefined
}

/**
 * Admit one defaults read and report the effective profile default.
 * @param ctx - plugin context.
 * @param defaults - resolved profile defaults.
 * @param request - Node request.
 * @param response - Node response.
 * @param peer - the Peer WebServer admitted for this request, on DSH 0.3+.
 */
async function serveDefaults(ctx, defaults, request, response, peer) {
  try {
    const admission = admitRequest(ctx, request, peer)
    if ('rejection' in admission) {
      respond(response, admission.rejection, { reason: 'unauthorized' })
      return
    }
    if (admission.peer.principal.kind !== 'owner') {
      respond(response, 403, { reason: 'forbidden' })
      return
    }
    if (request.method !== 'GET') {
      respond(response, 405, { reason: 'method-not-allowed' })
      return
    }
    respond(response, 200, { outputStyle: defaults.outputStyle, styles: STYLES })
  } catch (error) {
    // The settings row reads this endpoint; a partial service graph must still
    // answer in the JSON shape it expects instead of a bare status.
    ctx.logger?.warn?.('prompt-optimizer: defaults read failed', error)
    if (response.headersSent === true) closeStream(response)
    else respond(response, 500, { reason: shortReason(error) })
  }
}

/**
 * Report the latest npm release beside the running version for a linked copy.
 * The probe caches a successful answer for five minutes; `?refresh=1` (Check
 * again) asks the registry again. Registry failures become a status value so
 * the Plugins page can show a retryable message instead of an HTTP error.
 * @param ctx - plugin context.
 * @param probe - cached version probe built once per apply.
 * @param request - Node request.
 * @param response - Node response.
 * @param peer - the Peer WebServer admitted for this request, on DSH 0.3+.
 */
async function serveVersion(ctx, probe, request, response, peer) {
  try {
    const admission = admitRequest(ctx, request, peer)
    if ('rejection' in admission) {
      respond(response, admission.rejection, { reason: 'unauthorized' })
      return
    }
    if (admission.peer.principal.kind !== 'owner') {
      respond(response, 403, { reason: 'forbidden' })
      return
    }
    if (request.method !== 'GET') {
      respond(response, 405, { reason: 'method-not-allowed' })
      return
    }
    const url = new URL(request.url ?? VERSION_ENDPOINT, 'http://localhost')
    try {
      respond(response, 200, await probe(url.searchParams.get('refresh') === '1'))
    } catch {
      respond(response, 200, {
        name: PACKAGE_NAME,
        current: currentVersion(),
        latest: null,
        status: 'unreachable',
        registry: null,
        npmUrl: `https://www.npmjs.com/package/${PACKAGE_NAME}`,
        releaseUrl: `${REPOSITORY_URL}/releases/latest`,
        checkedAt: Date.now(),
      })
    }
  } catch (error) {
    ctx.logger?.warn?.('prompt-optimizer: version check failed', error)
    if (response.headersSent === true) closeStream(response)
    else respond(response, 500, { reason: shortReason(error) })
  }
}

/**
 * Admit, validate, and stream one rewrite.
 * @param ctx - plugin context.
 * @param defaults - resolved profile defaults.
 * @param active - per-Session in-flight controllers; a newer request supersedes.
 * @param request - Node request.
 * @param response - Node response.
 * @param peer - the Peer WebServer admitted for this request, on DSH 0.3+.
 */
async function serve(ctx, defaults, active, request, response, peer) {
  try {
    const admission = admitRequest(ctx, request, peer)
    if ('rejection' in admission) {
      respond(response, admission.rejection, { reason: 'unauthorized' })
      return
    }
    // Rewrites spend the owner's model tokens.
    if (admission.peer.principal.kind !== 'owner') {
      respond(response, 403, { reason: 'forbidden' })
      return
    }
    if (request.method !== 'POST') {
      respond(response, 405, { reason: 'method-not-allowed' })
      return
    }
    if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      respond(response, 415, { reason: 'unsupported-media-type' })
      return
    }

    let body
    try {
      body = await readJsonBody(request)
    } catch {
      respond(response, 400, { reason: 'invalid-body' })
      return
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      respond(response, 400, { reason: 'invalid-body' })
      return
    }

    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (sessionId === '') {
      respond(response, 400, { reason: 'missing-session' })
      return
    }

    const draft = typeof body.draft === 'string' ? body.draft : ''
    if (draft.trim() === '') {
      respond(response, 400, { reason: 'no-draft' })
      return
    }
    // Refuse instead of rewriting a prefix: the Client would otherwise replace
    // the whole draft with an answer that never saw its tail.
    if (draft.length > MAX_DRAFT_CHARS) {
      respond(response, 400, { reason: 'draft-too-long' })
      return
    }

    const session = ctx.sessions.get(sessionId)
    if (session === undefined) {
      // The session list can move under us; the Client shows the reason.
      respond(response, 200, { reason: 'session-not-live' })
      return
    }

    // A per-request override wins; an unknown value falls back to the profile
    // default instead of failing the rewrite.
    const requestedStyle = typeof body.outputStyle === 'string' ? body.outputStyle : ''
    const outputStyle = STYLES.includes(requestedStyle) ? requestedStyle : defaults.outputStyle

    const route = resolveRoute(ctx, session)
    const prepared = await pickRoute(ctx, route, requestedRoute(body.route))
    if (prepared === undefined) {
      respond(response, 200, { reason: 'no-route' })
      return
    }
    if (prepared.error !== undefined) {
      // The route exists but its adapter cannot prepare this call; report what
      // the adapter said instead of claiming there is no model at all.
      ctx.logger?.warn?.('prompt-optimizer: model route preparation failed', prepared.error)
      respond(response, 200, { reason: shortReason(prepared.error) })
      return
    }

    const metaLanguage = detectLanguage(draft)

    // Last-wins per Session: two tabs rewriting the same session would
    // otherwise race their panels, and the older answer is never shown anyway.
    const previous = active.get(sessionId)
    if (previous !== undefined) previous.abort()
    const supersede = new AbortController()
    active.set(sessionId, supersede)

    const disconnect = watchDisconnect(response)
    openStream(response)
    const deadline = createDeadline([
      { signal: disconnect.signal, reason: 'disconnect' },
      { signal: supersede.signal, reason: 'superseded' },
    ], defaults.timeoutMs)
    try {
      sendEvent(response, {
        type: 'meta',
        provider: prepared.route.provider,
        model: prepared.route.model,
        language: metaLanguage,
        outputStyle,
      })
      const text = await runRewrite({
        ctx,
        route: prepared.route,
        call: prepared.call,
        draft,
        outputStyle,
        metaLanguage,
        sessionId,
        signal: deadline.signal,
        emit: {
          delta: (delta) => {
            if (!deadline.signal.aborted) sendEvent(response, { type: 'delta', text: delta })
          },
          reset: () => {
            if (!deadline.signal.aborted) sendEvent(response, { type: 'reset' })
          },
        },
      })
      if (deadline.signal.aborted) {
        reportAbort(ctx, deadline, response)
        return
      }
      sendEvent(response, { type: 'done', text })
    } catch (error) {
      if (deadline.signal.aborted) {
        reportAbort(ctx, deadline, response)
      } else {
        ctx.logger?.warn?.('prompt-optimizer: rewrite failed', error)
        sendEvent(response, { type: 'error', reason: shortReason(error) })
      }
    } finally {
      deadline.dispose()
      if (active.get(sessionId) === supersede) active.delete(sessionId)
      closeStream(response)
    }
  } catch (error) {
    if (response.headersSent === true) closeStream(response)
    else respond(response, 500, { reason: shortReason(error) })
  }
}

/** Tell the Client why a run stopped, unless it stopped because it left. */
function reportAbort(ctx, deadline, response) {
  const reason = deadline.reason()
  if (reason === 'timeout' || reason === 'superseded') {
    if (reason === 'timeout') ctx.logger?.warn?.(`prompt-optimizer: rewrite timed out after ${deadline.timeoutMs()}ms`)
    sendEvent(response, { type: 'error', reason })
  }
}

/**
 * Resolve the Peer one request speaks for.
 *
 * DSH 0.3+ WebServer authenticates a `required` exact route before invoking its
 * handler and passes the admitted Peer as the handler's third argument. Asking
 * Connection to admit a second time is not just redundant: on 0.3 the
 * `connection` service re-routes `connection.authentication` reads through the
 * caller's Context, so `ctx.connection.admit()` throws
 * `cannot get property "connection.authentication" without inject` for every
 * plugin that injects only `connection`. The route's default `required` policy
 * already ran Connection's trusted-Host fence and credential verifiers, so the
 * supplied Peer is the same admission the old call computed.
 *
 * DSH 0.2.x has no per-route auth and calls handlers with `(request, response)`
 * only; when no Peer is supplied, fall back to the explicit admission that line
 * of DSH supports.
 *
 * @param ctx - plugin context exposing `connection`.
 * @param request - Node request.
 * @param peer - WebServer's admitted Peer, or undefined on 0.2.x.
 * @returns the PeerAdmission the caller then owner-checks.
 */
function admitRequest(ctx, request, peer) {
  if (peer !== undefined) return { peer }
  return ctx.connection.admit(request)
}

/**
 * Read the Client's pending composer route, if it sent one.
 * @param value - raw `route` field.
 * @returns the route pair, or undefined when absent/invalid.
 */
function requestedRoute(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { provider, model } = value
  if (typeof provider !== 'string' || provider === '') return undefined
  if (typeof model !== 'string' || model === '') return undefined
  return { provider, model }
}

/**
 * Prepare the best available route: the composer's pending selection when the
 * adapter accepts it, otherwise the Session's last route, otherwise the profile
 * default. Preparation resolves the adapter and validates the pair without
 * dispatching, so a stale selection falls back instead of failing the rewrite.
 * @returns `{route, call}`, `{route, error}` when the fallback cannot prepare,
 *   or undefined when no route exists at all.
 */
async function pickRoute(ctx, fallback, requested) {
  if (requested !== undefined) {
    try {
      return {
        route: requested,
        call: await prepareCall(ctx, requested, MAX_OUTPUT_TOKENS),
      }
    } catch {
      // The composer can name a model this process no longer mounts.
    }
  }
  if (fallback === undefined) return undefined
  try {
    return { route: fallback, call: await prepareCall(ctx, fallback, MAX_OUTPUT_TOKENS) }
  } catch (error) {
    return { route: fallback, error }
  }
}

/** Resolve one call under the current adapter registration. */
function prepareCall(ctx, route, maxTokens) {
  return ctx.llm.prepareCall(
    { provider: route.provider, model: route.model, maxTokens, temperature: TEMPERATURE },
    undefined,
    (controls) => controls,
  )
}

/**
 * Run the rewrite and validate the answer against the engine's own output
 * contract. A defective first answer is retried once with the defect as the
 * engine's diagnosis; a truncated answer gets one larger output budget instead
 * of being offered as complete.
 * @returns the sanitized prompt text.
 * @throws {Error} carrying the client-facing reason (a {@link RewriteError} code
 *   or a provider message).
 */
async function runRewrite({ ctx, route, call, draft, outputStyle, metaLanguage, sessionId, signal, emit }) {
  const escaped = escapeDraft(draft)
  let diagnosis
  let current = call
  let best = ''
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 0) emit.reset()
    let system
    try {
      system = buildOptimizePrompt(escaped, 'auto', undefined, undefined, outputStyle, metaLanguage, diagnosis)
    } catch (error) {
      throw new RewriteError(shortReason(error))
    }
    let result
    try {
      result = await runModel(current, system, metaLanguage, sessionId, signal, emit.delta)
    } catch (error) {
      // A retry can fail on its own; the first answer is still the better one.
      if (best !== '') return best
      throw error
    }
    const maxTokens = current.config.maxTokens ?? MAX_OUTPUT_TOKENS
    if (result.finish.kind === 'max-tokens') {
      if (attempt === 0 && maxTokens < MAX_OUTPUT_TOKENS_CAP) {
        current = await prepareCall(ctx, route, Math.min(maxTokens * 2, MAX_OUTPUT_TOKENS_CAP))
        continue
      }
      throw new RewriteError('truncated')
    }
    const clean = sanitizeOutput(result.text)
    if (clean === '') {
      if (best !== '') return best
      throw new RewriteError('empty-output')
    }
    best = clean
    const defect = outputDefect(clean, outputStyle)
    if (defect === '') return clean
    const next = diagnosisFor(defect)
    if (next === '' || attempt === MAX_ATTEMPTS - 1) return clean
    diagnosis = next
  }
  throw new RewriteError(best === '' ? 'empty-output' : 'truncated')
}

/**
 * Run one prepared model call over the supplied meta-prompt.
 * @returns the assembled text and the terminal finish reason.
 * @throws when the stream did not finish, or finished with a failure.
 */
async function runModel(call, system, metaLanguage, sessionId, signal, onDelta) {
  const messages = [
    {
      role: 'user',
      content: [{ type: 'text', text: USER_TURN[metaLanguage] ?? USER_TURN.en }],
    },
  ]
  let text = ''
  let finish
  const options = {
    ...call.config,
    messages,
    system,
    purpose: 'prompt-rewrite',
    ...sessionId === '' ? {} : { sessionId },
    signal,
  }
  for await (const chunk of call.stream(options)) {
    signal.throwIfAborted()
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
      onDelta(chunk.text)
    } else if (chunk.type === 'finish') {
      finish = chunk.reason
    }
  }
  if (finish === undefined) throw new RewriteError('unfinished')
  if (finish.kind !== 'stop' && finish.kind !== 'max-tokens') {
    const failure = finish.failure
    throw new Error(
      typeof failure?.message === 'string' && failure.message !== ''
        ? failure.message
        : typeof failure?.code === 'string' && failure.code !== ''
          ? failure.code
          : 'failed',
    )
  }
  return { text, finish }
}

/**
 * Strip the wrappers a model puts around an otherwise usable answer: one outer
 * code fence, and a leading "Here is the optimized prompt:" line.
 * @param text - raw model output.
 * @returns the prompt body.
 */
function sanitizeOutput(text) {
  let out = text.trim()
  const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(out)
  if (fenced !== null) out = fenced[1].trim()
  const lines = out.split('\n')
  if (lines.length > 1) {
    const first = lines[0].trim()
    if (first.length > 0 && first.length < 120 && LEADING_PROSE.test(first)) {
      out = lines.slice(1).join('\n').trim()
    }
  }
  return out
}

/**
 * Heading labels the `plain` style refuses: the four canonical names plus the
 * Chinese variants the engine's own checker accepts.
 */
const SECTION_HEADINGS = [...REQUIRED_SECTIONS, '角色', '任务', '背景', '上下文', '语境', '输出', '格式']

/** Whether a section heading appears anywhere in `text`. */
function hasSectionHeadings(text) {
  return SECTION_HEADINGS.some((label) => new RegExp(`^#{1,6}\\s*${label}(?![A-Za-z])`, 'm').test(text))
}

/** Whether the Role/Task/Goal labeled form appears (either language). */
function hasRoleTaskGoalLabels(text) {
  const zh = ['角色', '任务', '目标'].every((label) => new RegExp(`^${label}[:：]`, 'm').test(text))
  const en = ['Role', 'Task', 'Goal'].every((label) => new RegExp(`^${label}[:：]`, 'm').test(text))
  return zh || en
}

/**
 * Name the contract defect in one answer, or '' when it satisfies the style.
 * Only the checks the engine exports are used, plus the two fixed label shapes.
 */
function outputDefect(text, style) {
  if (style === 'plain') {
    if (!hasSubstantialContent(text, MIN_OUTPUT_CHARS)) return 'thin'
    if (hasSectionHeadings(text)) return 'headings'
    return ''
  }
  if (style === 'role-task-goal') {
    if (!hasRoleTaskGoalLabels(text)) return 'labels'
    if (!hasSubstantialContent(text, MIN_OUTPUT_CHARS)) return 'thin'
    return ''
  }
  if (!hasValidSections(text, MIN_OUTPUT_CHARS)) return hasAllSections(text) ? 'thin-sections' : 'sections'
  return ''
}

/** The corrective line the engine injects for a defect; '' when not retryable. */
function diagnosisFor(defect) {
  switch (defect) {
    case 'thin': return thinOutputMessage(MIN_OUTPUT_CHARS)
    case 'headings': return plainHeadingsMessage()
    case 'labels': return 'the output must use the labeled lines Role:, Task:, Goal: (or 角色:, 任务:, 目标:)'
    case 'sections': return INCOMPLETE_SECTIONS_MESSAGE
    case 'thin-sections': return thinSectionsMessage(MIN_OUTPUT_CHARS)
    default: return ''
  }
}

/** Prefer the route the Session already used, then the profile default. */
function resolveRoute(ctx, session) {
  const config = session.requestHeader?.()?.config
  if (typeof config?.provider === 'string' && config.provider !== ''
    && typeof config.model === 'string' && config.model !== '') return config
  const fallback = ctx.get('agentDefaultModel')?.currentSelection()
  if (typeof fallback?.provider === 'string' && fallback.provider !== ''
    && typeof fallback.model === 'string' && fallback.model !== '') return fallback
  return undefined
}

/** Short, safe reason text for a client that only displays it. */
function shortReason(error) {
  const message = error instanceof Error ? error.message : String(error)
  return message.length > 160 ? `${message.slice(0, 160)}…` : message
}

/**
 * Neutralize `$` replacement patterns in the draft before the engine splices it
 * into the meta-prompt. `buildOptimizePrompt()` embeds the draft with
 * `String.prototype.replace`, whose *string* replacement reads `$&`, `$'`, `` $` ``
 * and `$$` — so a draft such as "explain $& in sed" would inject the placeholder
 * itself, `$'` would drop text, and `` $` `` would duplicate the whole prompt
 * prefix into the instruction. Doubling every `$` makes that single replacement
 * emit the draft verbatim, because each `$$` collapses back to one `$`.
 * @param draft - the raw composer draft.
 * @returns the same text with every `$` doubled.
 */
function escapeDraft(draft) {
  return draft.split('$').join('$$')
}

/** A failure whose message is already the client-facing reason code. */
class RewriteError extends Error {
  constructor(reason) {
    super(reason)
    this.name = 'RewriteError'
  }
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      request.resume?.()
      reject(error)
    }
    request.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        fail(new Error('body-too-large'))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        reject(error)
      }
    })
    request.on('error', fail)
    request.on('aborted', () => fail(new Error('request-aborted')))
    request.on('close', () => fail(new Error('request-closed')))
  })
}

function openStream(response) {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff',
  })
  response.flushHeaders?.()
}

function sendEvent(response, event) {
  if (response.writableEnded || response.destroyed) return
  response.write(`data: ${JSON.stringify(event)}\n\n`)
}

function closeStream(response) {
  if (response.writableEnded || response.destroyed) return
  response.end()
}

function watchDisconnect(response) {
  const controller = new AbortController()
  response.on('close', () => {
    if (!response.writableEnded) controller.abort()
  })
  return controller
}

function respond(response, status, payload) {
  if (response.writableEnded || response.headersSent === true) return
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(JSON.stringify(payload))
}

/**
 * One deadline over several abort sources plus a timer, remembering why it
 * fired so the Client can be told the difference between a timeout, a
 * superseded run, and a closed tab.
 * @param sources - labelled upstream signals.
 * @param timeoutMs - whole-call deadline.
 */
function createDeadline(sources, timeoutMs) {
  const controller = new AbortController()
  let reason = ''
  let timedOut = false
  const bound = []
  const abortWith = (why) => {
    if (controller.signal.aborted) return
    reason = why
    controller.abort()
  }
  for (const source of sources) {
    if (source.signal.aborted) {
      abortWith(source.reason)
      break
    }
    const onAbort = () => abortWith(source.reason)
    source.signal.addEventListener('abort', onAbort, { once: true })
    bound.push([source.signal, onAbort])
  }
  const timer = setTimeout(() => {
    timedOut = true
    abortWith('timeout')
  }, timeoutMs)
  return {
    signal: controller.signal,
    reason: () => reason,
    timedOut: () => timedOut,
    timeoutMs: () => timeoutMs,
    dispose() {
      clearTimeout(timer)
      for (const [signal, onAbort] of bound) signal.removeEventListener('abort', onAbort)
    },
  }
}
