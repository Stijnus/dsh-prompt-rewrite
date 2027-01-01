/**
 * Browser half of the Prompt Rewrite plugin.
 *
 * Adds two composer entries:
 * - `conversation.input.right` — a ✨ control that rewrites the current draft.
 * - `conversation.input.dock`  — a non-modal panel streaming the rewrite, with
 *   Use / Undo / Copy / Close.
 *
 * The rewrite itself is the Host half's job: this module sends the draft (and
 * the composer's pending model) to `POST /prompt-optimizer/optimize`, renders
 * the SSE answer, and clears the stream on the `reset` a validation retry
 * sends. Nothing is sent to the agent, and replacing the draft is always an
 * explicit click.
 */

window.__ModuleLoader__.load({
  id: 'dsh-prompt-rewrite',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useSyncExternalStore } = React
    const ReactDOM = require('react-dom')

    // Its own namespace: the upstream engine's client uses 'prompt-optimizer'
    // and 'prompt-optimizer-client', and duplicate registration throws.
    const NS = 'dsh-prompt-rewrite'
    const PACKAGE_NAME = 'dsh-prompt-rewrite'
    const ENDPOINT = '/prompt-optimizer/optimize'
    const DEFAULTS_ENDPOINT = '/prompt-optimizer/defaults'
    const VERSION_ENDPOINT = '/prompt-optimizer/version'
    const MAX_DRAFT_CHARS = 6000

    /** Rewrite shapes accepted by the Host; mirrors its Config enum. */
    const STYLES = ['plain', 'sections', 'role-task-goal']
    /** Browser-scoped override of the profile's `outputStyle` default. */
    /** Quiet, user-initiated suite star link. */
    const STAR_SUITE_URL = 'https://github.com/Stijnus?tab=repositories&q=dsh'

    const STYLE_KEY = 'dsh-prompt-optimizer.outputStyle'
    const STYLE_SHORT_KEYS = {
      plain: 'stylePlainShort',
      sections: 'styleSectionsShort',
      'role-task-goal': 'styleRoleTaskGoalShort',
    }
    const STYLE_LABEL_KEYS = {
      plain: 'stylePlain',
      sections: 'styleSections',
      'role-task-goal': 'styleRoleTaskGoal',
    }
    /** The settings row's hint id, referenced by the select's aria-describedby. */
    const STYLE_HINT_ID = 'dsh-prompt-rewrite-style-description'

    const DICTIONARIES = {
      en: {
        label: 'Prompt rewrite',
        actionOptimize: 'Optimize prompt',
        actionOptimizing: 'Optimizing…',
        panelTitle: 'Optimized prompt',
        panelRegion: 'Optimized prompt preview',
        panelAnalyzing: 'Rewriting your prompt…',
        panelUse: 'Use',
        panelUndo: 'Undo',
        panelCopy: 'Copy',
        panelCopied: 'Copied',
        panelClose: 'Close',
        panelEmpty: 'No result yet.',
        panelApplied: 'Draft replaced. Undo restores the original text.',
        panelError: 'Optimization failed: {reason}',
        reasonUnauthorized: 'This browser is not signed in to the Harness. Reload the page and try again.',
        reasonForbidden: 'Only the Harness owner can rewrite prompts.',
        reasonSessionNotLive: 'This session is closed. Open a session and try again.',
        reasonNoRoute: 'No model is available for this session yet. Send a message first.',
        reasonNoDraft: 'Type a draft first.',
        reasonEmptyOutput: 'The model returned no text.',
        reasonUnfinished: 'The rewrite stopped before it finished.',
        reasonFailed: 'The model call failed.',
        reasonBadRequest: 'The Harness rejected the request.',
        reasonUnreadable: 'The Harness sent a response this plugin cannot read.',
        reasonTruncated: 'The model hit the output limit before finishing. Try a shorter draft.',
        reasonSuperseded: 'A newer rewrite replaced this one.',
        reasonDraftTooLong: 'This draft is too long to rewrite. Shorten it and try again.',
        reasonNoEditor: 'This composer cannot replace the draft.',
        announceReady: 'Rewrite ready. Use applies it to the draft.',
        panelReferences: '{count} reference(s) in this draft become plain text when applied.',
        panelBusy: 'Wait for the current message to finish sending.',
        panelCopyFailed: 'Copy failed',
        starSuite: 'Star the suite',
        starSuiteTitle: 'Star the Stijnus DSH plugin suite on GitHub',
        styleRowTitle: 'Prompt style',
        styleRowDescription:
          'Shape the rewritten prompt is written in. Plain keeps one continuous prompt; Sections uses Role / Task / Context / Format headings; Role-Task-Goal uses three labeled lines.',
        styleRowDefault: 'Profile default ({style})',
        styleRowUnavailable: 'The profile default could not be read; this browser keeps whichever style is chosen here.',
        stylePlain: 'Plain prompt',
        styleSections: 'Sections (Role / Task / Context / Format)',
        styleRoleTaskGoal: 'Role / Task / Goal',
        stylePlainShort: 'plain',
        styleSectionsShort: 'sections',
        styleRoleTaskGoalShort: 'role-task-goal',
        summary: 'Prompt style and version status.',
        versionTitle: 'Version information',
        versionRailTitle: 'Latest release',
        versionCheck: 'Check again',
        versionChecking: 'Checking…',
        versionUpToDate: 'Up to date',
        versionAvailable: 'Update available: {version}',
        versionAhead: 'Ahead of npm',
        versionAheadDetail: 'This local copy ({current}) is newer than the latest release ({latest}).',
        versionUnpublished: 'Not published on npm',
        versionUnpublishedDetail: 'There is no release to compare with this build.',
        versionUnreachable: 'Couldn’t check for updates',
        versionUnreachableDetail: 'The npm registry could not be reached. Try again later.',
        versionUnknown: 'Couldn’t compare versions',
        versionUnknownDetail: 'Installed {current}, latest {latest}.',
        versionLastChecked: 'Last checked at {time}',
        versionCurrent: 'Current version',
        versionLatest: 'Latest version',
        versionRelease: 'View release',
        versionLinkedNote: 'This copy is linked from a local folder. Update its git checkout to pick up a new release.',
      },
      zh: {
        label: '提示词改写',
        actionOptimize: '优化提示词',
        actionOptimizing: '优化中…',
        panelTitle: '优化后的提示词',
        panelRegion: '优化后的提示词预览',
        panelAnalyzing: '正在改写你的提示词…',
        panelUse: '使用',
        panelUndo: '撤销',
        panelCopy: '复制',
        panelCopied: '已复制',
        panelClose: '关闭',
        panelEmpty: '还没有结果。',
        panelApplied: '已替换草稿，点击撤销可恢复原文。',
        panelError: '优化失败：{reason}',
        reasonUnauthorized: '当前浏览器未登录 Harness，请刷新页面后重试。',
        reasonForbidden: '只有 Harness 所有者可以改写提示词。',
        reasonSessionNotLive: '该会话已关闭，请打开一个会话后重试。',
        reasonNoRoute: '该会话还没有可用模型，请先发送一条消息。',
        reasonNoDraft: '请先输入草稿。',
        reasonEmptyOutput: '模型没有返回任何内容。',
        reasonUnfinished: '改写尚未完成就中断了。',
        reasonFailed: '模型调用失败。',
        reasonBadRequest: 'Harness 拒绝了该请求。',
        reasonUnreadable: 'Harness 返回了本插件无法识别的响应。',
        reasonTruncated: '模型在完成前达到了输出上限，请缩短草稿后重试。',
        reasonSuperseded: '已有更新的改写取代了本次改写。',
        reasonDraftTooLong: '草稿过长，无法改写。请缩短后重试。',
        reasonNoEditor: '当前输入框无法替换草稿。',
        announceReady: '改写完成，点击「使用」可替换草稿。',
        panelReferences: '应用后有 {count} 个引用会变成纯文本。',
        panelBusy: '请等待当前消息发送完成。',
        panelCopyFailed: '复制失败',
        starSuite: '为插件套件点星',
        starSuiteTitle: '在 GitHub 上为 Stijnus 的 DSH 插件套件点星',
        styleRowTitle: '提示词形态',
        styleRowDescription:
          '控制改写后提示词的排版。纯文本：一整段连续提示词；分段：使用「角色 / 任务 / 背景 / 格式」小节标题；角色·任务·目标：三行标签式。',
        styleRowDefault: '配置文件默认（{style}）',
        styleRowUnavailable: '未能读取配置文件默认值；此处选择的形态仅保存在当前浏览器。',
        stylePlain: '纯文本',
        styleSections: '分段（角色 / 任务 / 背景 / 格式）',
        styleRoleTaskGoal: '角色 / 任务 / 目标',
        stylePlainShort: '纯文本',
        styleSectionsShort: '分段',
        styleRoleTaskGoalShort: '角色·任务·目标',
        summary: '提示词形态与版本状态。',
        versionTitle: '版本信息',
        versionRailTitle: '最新发布',
        versionCheck: '重新检查',
        versionChecking: '正在检查…',
        versionUpToDate: '已是最新版本',
        versionAvailable: '有新版本：{version}',
        versionAhead: '领先于 npm 版本',
        versionAheadDetail: '本地副本（{current}）比最新发布版本（{latest}）更新。',
        versionUnpublished: '尚未发布到 npm',
        versionUnpublishedDetail: '没有可与此构建比较的发布版本。',
        versionUnreachable: '无法检查更新',
        versionUnreachableDetail: '无法连接 npm registry，请稍后重试。',
        versionUnknown: '无法比较版本',
        versionUnknownDetail: '已安装 {current}，最新 {latest}。',
        versionLastChecked: '上次检查于 {time}',
        versionCurrent: '当前版本',
        versionLatest: '最新版本',
        versionRelease: '查看发布',
        versionLinkedNote: '此副本从本地文件夹链接。请更新其 git 检出以获取新版本。',
      },
    }

    /** Drop the browser override so the profile default applies again. */
    function clearStoredStyle() {
      try {
        window.localStorage?.removeItem(STYLE_KEY)
      } catch {
        // A blocked storage context keeps the stored value; the row still works.
      }
    }

    // ---- failure reporting -----------------------------------------------------

    /**
     * Host reasons this plugin knows how to explain. The endpoint answers
     * pre-flight failures with JSON (`{reason}`) under a 4xx status, or under
     * 200 when the session disappeared between the click and the read; a
     * provider failure carries its own free text instead of one of these codes.
     */
    const REASON_KEYS = {
      unauthorized: 'reasonUnauthorized',
      forbidden: 'reasonForbidden',
      'session-not-live': 'reasonSessionNotLive',
      'no-route': 'reasonNoRoute',
      'no-draft': 'reasonNoDraft',
      'empty-output': 'reasonEmptyOutput',
      unfinished: 'reasonUnfinished',
      failed: 'reasonFailed',
      truncated: 'reasonTruncated',
      superseded: 'reasonSuperseded',
      'draft-too-long': 'reasonDraftTooLong',
      'no-editor': 'reasonNoEditor',
      'invalid-body': 'reasonBadRequest',
      'missing-session': 'reasonBadRequest',
      'unsupported-media-type': 'reasonBadRequest',
      'method-not-allowed': 'reasonBadRequest',
      'invalid-response': 'reasonUnreadable',
    }

    /**
     * Reasons for the bare HTTP statuses a proxy or an admission layer can
     * return without a JSON body.
     */
    const STATUS_REASONS = {
      401: 'unauthorized',
      403: 'forbidden',
      405: 'method-not-allowed',
      413: 'draft-too-long',
      415: 'unsupported-media-type',
    }

    /** Localized text for one failure; unrecognised text passes through trimmed. */
    function describeReason(t, reason) {
      const code = typeof reason === 'string' ? reason : ''
      // Own-key lookup: a provider message could be any string, including one
      // that names an Object.prototype member.
      if (Object.hasOwn(REASON_KEYS, code)) return t(REASON_KEYS[code])
      const text = code.trim()
      return text === '' ? t('reasonUnfinished') : shortMessage(text)
    }

    /** Read the bounded `reason` of a JSON failure body, or null when there is none. */
    async function readFailureReason(response) {
      let text
      try {
        text = (await response.text()).slice(0, 4096)
      } catch {
        return null
      }
      if (text.trim() === '') return null
      try {
        const value = JSON.parse(text)
        return value !== null && typeof value === 'object' && typeof value.reason === 'string' && value.reason !== ''
          ? value.reason
          : null
      } catch {
        return null
      }
    }

    // ---- style preference ------------------------------------------------------

    /** Read the browser override, or '' when unset/invalid. */
    function readStoredStyle() {
      try {
        const value = window.localStorage?.getItem(STYLE_KEY)
        return STYLES.includes(value) ? value : ''
      } catch {
        return ''
      }
    }

    /** Persist the browser override; storage failures leave the profile default. */
    function storeStyle(value) {
      try {
        window.localStorage?.setItem(STYLE_KEY, value)
      } catch {
        // A private/blocked storage context still optimizes with the default.
      }
    }

    // ---- shared rewrite state -------------------------------------------------

    let snapshot = {
      open: false,
      status: 'idle', // idle | loading | done | error
      live: '',
      result: '',
      error: '',
      sessionId: null,
      provider: '',
      model: '',
      outputStyle: '',
      backup: null,
    }
    const listeners = new Set()
    let inflight = null

    function setState(patch) {
      snapshot = { ...snapshot, ...patch }
      for (const listener of listeners) listener()
    }

    function subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }

    function getSnapshot() {
      return snapshot
    }

    /**
     * Dismiss the panel and stop the running rewrite. The applied backup stays
     * in the store: closing the panel must never be the step that makes the
     * pre-rewrite draft unrecoverable, and the next rewrite resets it anyway.
     */
    function close() {
      if (inflight !== null) {
        inflight.abort()
        inflight = null
      }
      setState({ open: false, status: 'idle', live: '', error: '' })
    }

    /** Read one SSE response, calling `onEvent` for each decoded event. */
    async function consumeStream(response, signal, onEvent) {
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let at
        while ((at = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, at)
          buffer = buffer.slice(at + 2)
          const line = frame.split('\n').find((part) => part.startsWith('data:'))
          if (line === undefined) continue
          try {
            onEvent(JSON.parse(line.slice(5).trim()))
          } catch {
            // A malformed frame is skipped; the next one may still be valid.
          }
        }
        if (signal.aborted) break
      }
    }

    /**
     * Ask the Host to rewrite `draft` and stream the answer into the store.
     * @param sessionId - the Session whose composer holds the draft.
     * @param draft - the exact draft; over-long drafts are refused, never cut.
     * @param route - the composer's pending model, when the projection has one.
     */
    async function optimize(sessionId, draft, route) {
      if (inflight !== null) inflight.abort()
      const local = new AbortController()
      inflight = local
      setState({
        open: true,
        status: 'loading',
        live: '',
        result: '',
        error: '',
        sessionId,
        provider: '',
        model: '',
        outputStyle: '',
        backup: null,
      })
      // Refuse rather than rewrite a prefix: the answer would replace a draft
      // whose tail the model never saw.
      if (draft.length > MAX_DRAFT_CHARS) {
        setState({ status: 'error', error: 'draft-too-long' })
        if (inflight === local) inflight = null
        return
      }
      try {
        const response = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            draft,
            // Omitted when unset so the Host applies its profile Config default.
            outputStyle: readStoredStyle() || undefined,
            // The composer's pending selection; the Host validates it and falls
            // back to the Session route when the model is no longer mounted.
            ...route === undefined ? {} : { route },
          }),
          signal: local.signal,
        })
        if (local.signal.aborted || inflight !== local) return
        // The endpoint answers in two shapes: a streaming rewrite, and a JSON
        // `{reason}` for every failure it can name before the first token — a
        // 4xx for admission/validation, or 200 when the session stopped being
        // live between the click and the read. Reading only `response.ok` would
        // report all of them as an empty stream.
        const contentType = String(response.headers.get('content-type') ?? '').toLowerCase()
        if (!contentType.startsWith('text/event-stream')) {
          // Not a stream, so the body is readable exactly once: a JSON `{reason}`
          // is the Host naming the failure, anything else is a protocol error.
          const reason = await readFailureReason(response)
          if (local.signal.aborted || inflight !== local) return
          setState({
            status: 'error',
            error: reason ?? (response.ok
              ? 'invalid-response'
              : STATUS_REASONS[response.status] ?? `HTTP ${response.status}`),
          })
          return
        }
        if (response.body === null) {
          setState({ status: 'error', error: `HTTP ${response.status}` })
          return
        }
        let text = ''
        let settled = false
        await consumeStream(response, local.signal, (event) => {
          if (local.signal.aborted || inflight !== local || settled) return
          if (event === null || typeof event !== 'object') return
          if (event.type === 'meta') {
            setState({
              provider: String(event.provider ?? ''),
              model: String(event.model ?? ''),
              outputStyle: STYLES.includes(event.outputStyle) ? event.outputStyle : '',
            })
          } else if (event.type === 'delta') {
            text += typeof event.text === 'string' ? event.text : ''
            setState({ live: text })
          } else if (event.type === 'reset') {
            // A retried attempt starts over; the previous draft of the answer
            // is not part of the result.
            text = ''
            setState({ live: '' })
          } else if (event.type === 'done') {
            settled = true
            text = typeof event.text === 'string' && event.text !== '' ? event.text : text
            setState({ status: 'done', result: text, live: text })
          } else if (event.type === 'error') {
            settled = true
            setState({ status: 'error', error: String(event.reason ?? 'failed') })
          }
        })
        if (!settled && !local.signal.aborted && getSnapshot().status === 'loading') {
          if (text.trim() === '') setState({ status: 'error', error: 'empty-output' })
          else setState({ status: 'error', error: 'unfinished' })
        }
      } catch (error) {
        if (local.signal.aborted || inflight !== local) return
        setState({ status: 'error', error: shortMessage(error) })
      } finally {
        if (inflight === local) inflight = null
      }
    }

    function shortMessage(error) {
      const message = error instanceof Error ? error.message : String(error)
      return message.length > 120 ? `${message.slice(0, 120)}…` : message
    }

    // ---- controls -------------------------------------------------------------

    const SPARKLE = h(
      'svg',
      { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false' },
      h('path', {
        d: 'M8 1.5l1.35 3.4 3.4 1.35-3.4 1.35L8 11l-1.35-3.4L3.25 6.25l3.4-1.35L8 1.5z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M12.6 10.4l.65 1.65 1.65.65-1.65.65-.65 1.65-.65-1.65-1.65-.65 1.65-.65.65-1.65z',
        fill: 'currentColor',
        opacity: 0.75,
      }),
    )

    /**
     * Set when the trigger was activated from the keyboard, so the panel that
     * opens can take focus instead of leaving it on the composer.
     */
    let focusOnOpen = false

    function createOptimizeButton(t) {
      return function OptimizeButton(props) {
        const state = useSyncExternalStore(subscribe, getSnapshot)
        const draft = props.useInput((value) => (value === undefined ? '' : value.draft || ''))
        // Part of the session standard kit; read through the optional face so a
        // kit without it degrades to the Host's own route instead of throwing.
        const readProjection = props.useProjection ?? (() => undefined)
        const pending = readProjection('modelSelection')?.next ?? undefined
        const busy = state.status === 'loading' && state.sessionId === props.sessionId
        const disabled = busy || draft.trim() === ''
        const label = busy ? t('actionOptimizing') : t('actionOptimize')
        const route = pending === undefined
          ? undefined
          : { provider: pending.provider, model: pending.model }
        return h(
          'button',
          {
            type: 'button',
            className: 'dsh-prompt-rewrite-trigger',
            'aria-label': label,
            title: label,
            'aria-busy': busy ? 'true' : undefined,
            disabled,
            onClick: (event) => {
              if (disabled) return
              // A keyboard activation reports no click count; a mouse click has
              // one. Only the former moves focus into the panel it opened.
              if (event?.detail === 0) focusOnOpen = true
              void optimize(props.sessionId, draft, route)
            },
          },
          busy
            ? h('span', { className: 'dsh-prompt-rewrite-spin', 'aria-hidden': true })
            : SPARKLE,
          h('span', null, label),
        )
      }
    }

    // The dock slot renders its entries with no width wrapper, so the entry
    // itself must adopt the host's composer-column geometry: full-bleed is what
    // a dock entry becomes without it. `--dsh-chat-content-width` is inherited
    // from the conversation body and already resolves to the transcript /
    // composer column (clamp 680-920px, user-draggable), which is exactly the
    // width the host's own dock panels use.
    const dockStyle = {
      boxSizing: 'border-box',
      width: '100%',
      maxWidth: 'var(--dsh-chat-content-width, 920px)',
      margin: '0 auto calc(0px - var(--dsh-composer-stack-gap, 6px) - 3px)',
      flex: 'none',
    }

    // Dock panels merge into the composer card below: top-only radius, no
    // bottom border, and no outer gap.
    const panelStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
      padding: '10px 14px 12px',
      border: '0.5px solid var(--dsw-alias-border-l1)',
      borderBottom: 'none',
      borderRadius: 'var(--dsw-radius-lg, 16px) var(--dsw-radius-lg, 16px) 0 0',
      background: 'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1))',
      backdropFilter: 'var(--dsw-menu-backdrop-filter, none)',
      color: 'var(--dsw-alias-label-primary)',
      fontSize: 13,
      overflow: 'hidden',
    }

    const headerStyle = { display: 'flex', alignItems: 'center', gap: 8 }
    const titleStyle = { fontWeight: 600, fontSize: 13 }
    const badgeStyle = {
      marginLeft: 'auto',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 11,
      color: 'var(--dsw-alias-label-secondary)',
    }
    const bodyStyle = {
      margin: 0,
      paddingRight: 2,
      fontFamily: 'inherit',
      fontSize: 13,
      lineHeight: 1.55,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      maxHeight: '40vh',
      overflowY: 'auto',
    }
    const appliedStyle = {
      color: 'var(--dsw-alias-state-success-primary)',
      fontSize: 12,
    }
    const hintStyle = { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }

    /** Announced to screen readers without occupying layout. */
    const visuallyHidden = {
      position: 'absolute',
      width: 1,
      height: 1,
      margin: -1,
      padding: 0,
      overflow: 'hidden',
      clip: 'rect(0 0 0 0)',
      whiteSpace: 'nowrap',
      border: 0,
    }

    function actionStyle(primary) {
      return {
        font: 'inherit',
        fontSize: 12,
        padding: '4px 10px',
        borderRadius: 8,
        cursor: 'pointer',
        border: `1px solid ${primary ? 'transparent' : 'var(--dsw-alias-border-l1)'}`,
        background: primary ? 'var(--dsw-alias-brand-primary)' : 'transparent',
        color: primary ? 'var(--dsw-alias-bg-base)' : 'var(--dsw-alias-label-primary)',
      }
    }

    const settingRowStyle = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 24,
      padding: '16px 0',
      borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
    }
    const settingLabelStyle = { minWidth: 0 }
    const settingTitleStyle = { fontSize: 14, lineHeight: '20px' }
    const settingHintStyle = {
      marginTop: 4,
      maxWidth: 520,
      fontSize: 12,
      lineHeight: '18px',
      color: 'var(--dsw-alias-label-secondary)',
    }
    const settingSelectStyle = {
      flex: 'none',
      font: 'inherit',
      fontSize: 13,
      padding: '6px 10px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
      minWidth: 240,
    }

    /**
     * General settings row: pick the rewrite shape. The value is a browser
     * override; until it is changed the row shows the Host's Config default,
     * fetched from the package's own defaults endpoint.
     */
    function createStyleSetting(t) {
      return function StyleSetting() {
        const [stored, setStored] = useState(() => readStoredStyle())
        const [profileStyle, setProfileStyle] = useState('plain')
        const [profileRead, setProfileRead] = useState('loading')

        useEffect(() => {
          let cancelled = false
          fetch(DEFAULTS_ENDPOINT)
            .then((response) => (response.ok ? response.json() : null))
            .then((data) => {
              if (cancelled) return
              if (data !== null && STYLES.includes(data.outputStyle)) {
                setProfileStyle(data.outputStyle)
                setProfileRead('ready')
              } else {
                setProfileRead('failed')
              }
            })
            .catch(() => {
              if (!cancelled) setProfileRead('failed')
            })
          return () => {
            cancelled = true
          }
        }, [])

        const onChange = (event) => {
          const value = event.target.value
          if (value === '') {
            clearStoredStyle()
            setStored('')
            return
          }
          if (!STYLES.includes(value)) return
          storeStyle(value)
          setStored(value)
        }

        const profileLabel = t('styleRowDefault', { style: t(STYLE_LABEL_KEYS[profileStyle]) })
        const unavailable = profileRead === 'failed'

        return h(
          'div',
          { style: settingRowStyle },
          h(
            'div',
            { style: settingLabelStyle },
            h('div', { style: settingTitleStyle }, t('styleRowTitle')),
            h(
              'div',
              { id: STYLE_HINT_ID, style: settingHintStyle },
              unavailable ? `${t('styleRowDescription')} ${t('styleRowUnavailable')}` : t('styleRowDescription'),
            ),
          ),
          h(
            'select',
            {
              style: settingSelectStyle,
              value: stored,
              'aria-label': t('styleRowTitle'),
              'aria-describedby': STYLE_HINT_ID,
              onChange,
            },
            h('option', { value: '' }, profileLabel),
            h('option', { value: 'plain' }, t('stylePlain')),
            h('option', { value: 'sections' }, t('styleSections')),
            h('option', { value: 'role-task-goal' }, t('styleRoleTaskGoal')),
          ),
        )
      }
    }

    const VERSION_CSS = [
      '.dpr-version{display:flex;flex-direction:column;gap:12px;min-width:0;max-width:720px;margin-top:24px;padding-top:20px;border-top:.5px solid var(--dsw-alias-border-l2)}',
      '.dpr-version__head{display:flex;align-items:center;justify-content:space-between;gap:12px}',
      '.dpr-version__title{margin:0;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dpr-version__check{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;padding:4px 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
      '.dpr-version__check:disabled{opacity:.5;cursor:default}',
      '.dpr-version__check:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dpr-version__panel{display:flex;align-items:center;gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2)}',
      '.dpr-version__glyph{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:28px;height:28px;border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}',
      '.dpr-version__glyph[data-tone="info"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.dpr-version__glyph[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary)}',
      '.dpr-version__glyph[data-tone="error"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}',
      '.dpr-version__text{display:grid;gap:2px;min-width:0}',
      '.dpr-version__status{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dpr-version__sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dpr-version__facts{display:flex;flex-wrap:wrap;gap:12px 40px;margin:0}',
      '.dpr-version__fact{display:grid;gap:2px}',
      '.dpr-version__fact dt{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dpr-version__fact dd{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.dpr-version__footer{display:grid;gap:6px}',
      '.dpr-version__link{justify-self:start;font-size:12px;line-height:18px;color:var(--dsw-alias-brand-primary);text-decoration:none}',
      '.dpr-version__note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.dpr-version__spinner{box-sizing:border-box;width:14px;height:14px;border:2px solid var(--dsw-alias-state-idle-primary,var(--dsw-alias-border-l2));border-top-color:var(--dsw-alias-label-primary);border-radius:50%;animation:dpr-version-spin .8s linear infinite}',
      '@keyframes dpr-version-spin{to{transform:rotate(360deg)}}',
      '@media (hover:hover){.dpr-version__check:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.dpr-version__link:hover{text-decoration:underline}}',
      '@media (prefers-reduced-motion:reduce){.dpr-version__spinner{animation:none}}',
      '.dpr-version--rail{max-width:none;margin-top:0;padding-top:0;border-top:0;gap:10px}',
    ].join('')

    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    /** Local wall-clock time of a check, as 24-hour HH:MM. */
    function formatCheckedAt(milliseconds) {
      const date = new Date(milliseconds)
      return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    /** Fill `{name}` placeholders in one localized message. */
    function localized(t, key, values) {
      let message = t(key)
      for (const name of Object.keys(values ?? {})) message = message.replace(`{${name}}`, String(values[name]))
      return message
    }

    /** Inline refresh glyph; built when rendered so the module factory never calls h at load time. */
    function RefreshGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M13 8a5 5 0 1 1-1.5-3.6' }),
        h('path', { d: 'M13.4 2.8v3h-3' }),
      )
    }

    const VERSION_GLYPH_PATHS = {
      ok: [['path', { key: 'check', d: 'M3.2 8.4l3 3 6.6-6.8' }]],
      info: [
        ['path', { key: 'shaft', d: 'M8 2.6v8.2' }],
        ['path', { key: 'head', d: 'M4.8 7.6L8 10.8l3.2-3.2' }],
        ['path', { key: 'base', d: 'M3 13.4h10' }],
      ],
      warn: [
        ['path', { key: 'triangle', d: 'M8 2.4l6 10.4H2z' }],
        ['path', { key: 'mark', d: 'M8 6.2v3.4' }],
        ['circle', { key: 'dot', cx: 8, cy: 11.6, r: 0.6, fill: 'currentColor', stroke: 'none' }],
      ],
      error: [
        ['circle', { key: 'circle', cx: 8, cy: 8, r: 5.6 }],
        ['path', { key: 'x1', d: 'M5.8 5.8l4.4 4.4' }],
        ['path', { key: 'x2', d: 'M10.2 5.8l-4.4 4.4' }],
      ],
    }

    function VersionGlyph({ tone }) {
      const paths = VERSION_GLYPH_PATHS[tone] ?? VERSION_GLYPH_PATHS.warn
      return h('span', { className: 'dpr-version__glyph', 'data-tone': tone, 'aria-hidden': 'true' },
        h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          ...paths.map(([type, props]) => h(type, props))),
      )
    }

    /**
     * Version information on the bundle's Plugins page. The Host asks npm for
     * the latest release; this card compares it with the running package and
     * lets the user ask again. A linked local copy is never replaced here.
     */
    function VersionInformation({ t, variant }) {
      const rail = variant === 'rail'
      const [result, setResult] = React.useState(null)
      const [failed, setFailed] = React.useState(false)
      const [busy, setBusy] = React.useState(true)
      const sequence = React.useRef(0)

      async function load(refresh) {
        const current = ++sequence.current
        setBusy(true)
        setFailed(false)
        try {
          const response = await fetch(VERSION_ENDPOINT + (refresh ? '?refresh=1' : ''), { headers: { accept: 'application/json' } })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const value = await response.json()
          if (current !== sequence.current) return
          setResult(value)
        } catch {
          if (current !== sequence.current) return
          setFailed(true)
        } finally {
          if (current === sequence.current) setBusy(false)
        }
      }

      React.useEffect(() => {
        void load(false)
        return () => { sequence.current += 1 }
      }, [])

      let tone = 'ok'
      let title = t('versionChecking')
      let sub = null
      const checkedAt = result !== null && typeof result === 'object' && Number.isFinite(result.checkedAt)
        ? formatCheckedAt(result.checkedAt)
        : null
      if (failed) {
        tone = 'error'
        title = t('versionUnreachable')
        sub = t('versionUnreachableDetail')
      } else if (result !== null && typeof result === 'object') {
        if (result.status === 'update-available') {
          tone = 'info'
          title = localized(t, 'versionAvailable', { version: result.latest })
          sub = checkedAt === null ? null : localized(t, 'versionLastChecked', { time: checkedAt })
        } else if (result.status === 'ahead') {
          tone = 'info'
          title = t('versionAhead')
          sub = localized(t, 'versionAheadDetail', { current: result.current, latest: result.latest })
        } else if (result.status === 'unpublished') {
          tone = 'warn'
          title = t('versionUnpublished')
          sub = t('versionUnpublishedDetail')
        } else if (result.status === 'unknown') {
          tone = 'warn'
          title = t('versionUnknown')
          sub = localized(t, 'versionUnknownDetail', { current: result.current, latest: result.latest })
        } else if (result.status === 'unreachable') {
          tone = 'error'
          title = t('versionUnreachable')
          sub = t('versionUnreachableDetail')
        } else {
          title = t('versionUpToDate')
          sub = checkedAt === null ? null : localized(t, 'versionLastChecked', { time: checkedAt })
        }
      }

      const facts = result !== null && typeof result === 'object'
        && (rail ? typeof result.latest === 'string' : typeof result.current === 'string')
        ? h('dl', { className: 'dpr-version__facts' },
          rail ? null : h('div', { className: 'dpr-version__fact' }, h('dt', null, t('versionCurrent')), h('dd', null, result.current)),
          typeof result.latest === 'string'
            ? h('div', { className: 'dpr-version__fact' }, h('dt', null, t('versionLatest')), h('dd', null, result.latest))
            : null,
          )
        : null
      const footer = result !== null && typeof result === 'object' && result.status === 'update-available'
        ? h('div', { className: 'dpr-version__footer' },
          typeof result.releaseUrl === 'string'
            ? h('a', { className: 'dpr-version__link', href: result.releaseUrl, target: '_blank', rel: 'noopener noreferrer' }, t('versionRelease'))
            : null,
          h('p', { className: 'dpr-version__note' }, t('versionLinkedNote')),
          )
        : null

      return h('div', {
        className: rail ? 'dpr-version dpr-version--rail' : 'dpr-version',
        'data-plugin-version-check': busy && result === null ? 'checking' : failed ? 'error' : (result?.status ?? 'unknown'),
      },
        h('style', null, VERSION_CSS),
        h('div', { className: 'dpr-version__head' },
          h('h4', { className: 'dpr-version__title' }, t(rail ? 'versionRailTitle' : 'versionTitle')),
          h('button', { type: 'button', className: 'dpr-version__check', disabled: busy, onClick: () => { void load(true) } },
            h(RefreshGlyph),
            h('span', null, busy ? t('versionChecking') : t('versionCheck')),
          ),
        ),
        h('div', { className: 'dpr-version__panel', role: 'status', 'aria-live': 'polite' },
          busy && result === null
            ? h('span', { className: 'dpr-version__spinner', 'aria-hidden': 'true' })
            : h(VersionGlyph, { tone }),
          h('div', { className: 'dpr-version__text' },
            h('span', { className: 'dpr-version__status' }, title),
            sub === null ? null : h('span', { className: 'dpr-version__sub' }, sub),
          ),
        ),
        facts,
        footer,
      )
    }

    const VERSION_RAIL_SELECTOR = `[data-plugin-detail="${PACKAGE_NAME}"] [data-package-info]`

    /**
     * The plugin page owns the right-hand version rail but declares no slot inside
     * it. Mount the status card as the rail's last child, after the native version
     * facts, so it stays beside the settings instead of scrolling below the form.
     */
    function VersionRail({ t }) {
      const [mount, setMount] = React.useState(null)
      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return undefined
        const aside = document.querySelector(VERSION_RAIL_SELECTOR)
        if (aside === null || typeof aside.append !== 'function') return undefined
        const container = document.createElement('div')
        container.className = 'dpr-version-rail'
        container.setAttribute('data-plugin-version-rail', '')
        aside.append(container)
        setMount(container)
        return () => { container.remove() }
      }, [])
      if (mount === null) return null
      return ReactDOM.createPortal(h(VersionInformation, { t, variant: 'rail' }), mount)
    }

    function createResultDock(t) {
      return function OptimizerResultDock(props) {
        const state = useSyncExternalStore(subscribe, getSnapshot)
        const draft = props.useInput((value) => (value === undefined ? '' : value.draft || ''))
        const phase = props.useInput((value) => (value === undefined ? 'plain' : value.phase ?? 'plain'))
        const references = props.useInput((value) => (value === undefined || !Array.isArray(value.occurrences)
          ? 0
          : value.occurrences.length))
        const [copyState, setCopyState] = useState('idle')
        const panelRef = useRef(null)
        const bodyRef = useRef(null)
        /** Follow the stream unless the reader scrolled up to read. */
        const followRef = useRef(true)
        const owns = state.open && state.sessionId === props.sessionId
        const actions = props.inputActions
        // Derived before the effects below, which depend on it.
        const text = state.result || state.live

        useEffect(() => {
          if (copyState === 'idle') return undefined
          const timer = setTimeout(() => setCopyState('idle'), 1500)
          return () => clearTimeout(timer)
        }, [copyState])

        useEffect(() => {
          if (text === '') {
            followRef.current = true
            return
          }
          if (!followRef.current) return
          const node = bodyRef.current
          if (node !== null) node.scrollTop = node.scrollHeight
        }, [text])

        useEffect(() => {
          if (!owns || !focusOnOpen) return undefined
          focusOnOpen = false
          const node = panelRef.current
          node?.focus?.()
          return undefined
        }, [owns])

        useEffect(() => {
          if (!owns) return undefined
          const onKey = (event) => {
            if (event.key !== 'Escape' || event.defaultPrevented === true) return
            if (state.status === 'loading') return
            // Closing an applied panel ends the undo window, and every popover
            // in the app also listens for Escape on document. Once a draft has
            // been replaced, only an Escape raised inside the panel may close it.
            if (state.backup !== null) {
              const node = panelRef.current
              if (node === null || node === undefined) return
              if (node.contains(document.activeElement) !== true) return
            }
            event.stopPropagation()
            close()
          }
          document.addEventListener('keydown', onKey)
          return () => document.removeEventListener('keydown', onKey)
        }, [owns, state.status, state.backup])

        // The dock belongs to the session it was opened in.
        if (!owns) return null

        const reasoning = state.status === 'loading' && text === ''
        const modelLabel = [state.provider, state.model].filter(Boolean).join(' / ')
        const styleLabel =
          state.outputStyle !== '' ? t(STYLE_SHORT_KEYS[state.outputStyle] ?? 'stylePlainShort') : ''
        const badgeText = [modelLabel, styleLabel].filter(Boolean).join(' · ')

        /**
         * Replace the whole draft. `setDraft` is the only correct primitive: the
         * `insertText` fallback would splice the answer in at the caret, and it
         * reports a refusal this panel would otherwise announce as success.
         */
        const writeDraft = (next) => {
          if (actions === undefined || actions === null) return false
          if (typeof actions.setDraft !== 'function') return false
          actions.setDraft(next)
          return true
        }

        /**
         * Use is only safe while the composer accepts an edit: during
         * adjudication/submission the editor is read-only, and the draft that
         * would be captured as the undo backup is mid-send.
         */
        const editable = phase === 'plain'
        const applied = state.backup !== null
        const canApply = editable && text.trim() !== '' && state.status === 'done' && !applied

        const onUse = () => {
          if (!canApply) return
          if (!writeDraft(text.trim())) {
            setState({ status: 'error', error: 'no-editor' })
            return
          }
          setState({ backup: draft })
        }

        const onUndo = () => {
          if (state.backup === null || !editable) return
          if (!writeDraft(state.backup)) {
            setState({ status: 'error', error: 'no-editor' })
            return
          }
          setState({ backup: null })
        }

        const onCopy = async () => {
          if (text.trim() === '') return
          try {
            await navigator.clipboard.writeText(text.trim())
            setCopyState('copied')
          } catch {
            setCopyState('failed')
          }
        }

        const copyLabel = copyState === 'copied'
          ? t('panelCopied')
          : copyState === 'failed' ? t('panelCopyFailed') : t('panelCopy')
        const useTitle = editable ? undefined : t('panelBusy')

        return h(
          'div',
          { style: dockStyle },
          h(
            'div',
            {
              ref: panelRef,
              // Focusable so a keyboard-activated open can move focus here; not
              // in the tab order, because the panel is not a destination.
              tabIndex: -1,
              style: panelStyle,
              role: 'region',
              'aria-label': t('panelRegion'),
            },
            h(
              'div',
              { style: headerStyle },
              SPARKLE,
              h('span', { style: titleStyle }, t('panelTitle')),
              badgeText !== '' ? h('span', { style: badgeStyle }, badgeText) : null,
            ),
            reasoning ? h('div', { style: hintStyle, role: 'status' }, t('panelAnalyzing')) : null,
            state.status === 'error'
              ? h(
                  'div',
                  { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 }, role: 'alert' },
                  // A function replacement keeps `$&`/`$'` in a provider
                  // message from being read as a replacement pattern.
                  t('panelError').replace('{reason}', () => describeReason(t, state.error)),
                )
              : null,
            text !== ''
              ? h('pre', {
                  ref: bodyRef,
                  style: bodyStyle,
                  onScroll: () => {
                    const node = bodyRef.current
                    if (node !== null) {
                      followRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
                    }
                  },
                }, text)
              : null,
            state.status !== 'error' && text === '' && !reasoning
              ? h('div', { style: hintStyle }, t('panelEmpty'))
              : null,
            // The streaming text is not a live region (it would read every
            // token); the finished answer is announced once instead.
            state.status === 'done' && !applied
              ? h('div', { role: 'status', 'aria-live': 'polite', style: visuallyHidden }, t('announceReady'))
              : null,
            // Applying replaces the whole draft with plain text, so reference
            // chips in it become their flattened clipboard form.
            !applied && references > 0
              ? h('div', { style: hintStyle }, t('panelReferences', { count: String(references) }))
              : null,
            // After applying, the primary action becomes Undo; the note is a live
            // region so a screen reader announces the draft change.
            applied ? h('div', { style: appliedStyle, role: 'status', 'aria-live': 'polite' }, t('panelApplied')) : null,
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              applied
                ? h(
                    'button',
                    {
                      type: 'button',
                      title: useTitle,
                      style: editable
                        ? actionStyle(true)
                        : { ...actionStyle(true), opacity: 0.55, cursor: 'default' },
                      disabled: !editable,
                      onClick: onUndo,
                    },
                    t('panelUndo'),
                  )
                : h(
                    'button',
                    {
                      type: 'button',
                      title: useTitle,
                      style: canApply ? actionStyle(true) : { ...actionStyle(true), opacity: 0.55, cursor: 'default' },
                      disabled: !canApply,
                      onClick: onUse,
                    },
                    t('panelUse'),
                  ),
              h(
                'button',
                {
                  type: 'button',
                  style: actionStyle(false),
                  disabled: text.trim() === '',
                  onClick: onCopy,
                },
                copyLabel,
              ),
              h(
                'a',
                {
                  href: STAR_SUITE_URL,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  title: t('starSuiteTitle'),
                  style: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-link)', textDecoration: 'none', whiteSpace: 'nowrap' },
                },
                '\u2605 ' + t('starSuite'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: { ...actionStyle(false), marginLeft: 'auto' },
                  onClick: close,
                },
                t('panelClose'),
              ),
            ),
          ),
        )
      }
    }


    // Inline styles cannot express hover, focus-visible, or a keyframe, so the
    // control's chrome lives in one stylesheet the plugin owns and removes.
    const STYLE_TEXT = `
.dsh-prompt-rewrite-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 999px;
  background: var(--dsw-specific-selector, transparent);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-prompt-rewrite-trigger:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-prompt-rewrite-trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
@media (hover: hover) {
  .dsh-prompt-rewrite-trigger:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-solid, var(--dsw-specific-selector, transparent));
  }
}
.dsh-prompt-rewrite-spin {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--dsw-alias-border-l2);
  border-top-color: var(--dsw-alias-brand-primary);
  display: inline-block;
  animation: dsh-prompt-rewrite-spin 0.8s linear infinite;
}
@keyframes dsh-prompt-rewrite-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-prompt-rewrite-spin { animation-duration: 2.4s; }
}
`

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES))

        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = STYLE_TEXT
          document.head.appendChild(style)
          return () => style.remove()
        })

        // A disabled or reloaded plugin must not keep a paid rewrite running.
        ctx.effect(() => () => close())

        ctx.slots.inject('conversation.input.right', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.right',
              // Own cell id: the upstream engine's client uses 'prompt-optimizer'
              // in its own slots, and a shared cell key replaces its entry.
              id: 'prompt-rewrite',
              order: 25,
              label: () => t('label'),
            },
            createOptimizeButton(t),
          ),
        )

        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'prompt-rewrite',
              order: 25,
              label: () => t('panelTitle'),
            },
            createResultDock(t),
          ),
        )

        const StyleSetting = createStyleSetting(t)
        ctx.slots.inject('settings.general.item', () =>
          ctx.slots.register(
            { name: 'settings.general.item', id: 'prompt-rewrite', order: 55 },
            StyleSetting,
          ),
        )

        // The same Prompt style row on My Plugins -> Prompt Rewrite -> Settings.
        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            { name: 'plugins.bundle.config', key: PACKAGE_NAME },
            (props) => props?.view === 'summary' ? h('span', null, t('summary')) : h(StyleSetting, { t }),
          ),
        )

        // Version check beside the settings for this locally linked bundle.
        ctx.slots.inject('plugins.bundle.settings', () =>
          ctx.slots.register(
            { name: 'plugins.bundle.settings', id: 'prompt-rewrite-version', order: 60, label: () => t('versionTitle') },
            (props) => props?.subject?.pkg?.name === PACKAGE_NAME ? h(VersionRail, { t }) : null,
          ),
        )
      },
    }
  },
})
