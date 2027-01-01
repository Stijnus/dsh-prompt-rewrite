# dsh-prompt-rewrite

[English](./README.md) · [中文](./README.zh-CN.md)

[![npm](https://img.shields.io/npm/v/dsh-prompt-rewrite)](https://www.npmjs.com/package/dsh-prompt-rewrite)
[![npm provenance](https://img.shields.io/badge/npm%20provenance-SLSA%20v1-brightgreen)](https://www.npmjs.com/package/dsh-prompt-rewrite)
[![test](https://github.com/Stijnus/dsh-prompt-rewrite/actions/workflows/test.yml/badge.svg)](https://github.com/Stijnus/dsh-prompt-rewrite/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/dsh-prompt-rewrite)](LICENSE)
[![topic](https://img.shields.io/badge/topic-dsh--plugin-blue)](https://github.com/topics/dsh-plugin)

Rewrite the composer draft into a structured prompt before you send it. A ✨
**Optimize prompt** control next to the send button streams the rewrite from the
session's own model into a panel with **Use**, **Undo**, **Copy**, and **Close**.
Nothing is sent to the agent: the draft changes only when you press **Use**,
the answer is checked against the chosen style before it is offered, and an
over-long draft is refused rather than quietly cut.

**Current release: [latest on npm](https://www.npmjs.com/package/dsh-prompt-rewrite)** · [Install](#install) · [Usage](#usage) · [中文说明](#中文说明)

- **One control, four actions** — ✨ **Optimize prompt** rewrites the current
  draft; **Use** replaces it, **Undo** restores the pre-Use text, **Copy** keeps
  the result separately, and **Close** leaves the draft untouched.
- **Three prompt styles** — `plain` (default), `sections`, or
  `role-task-goal`, picked in Settings → General → Prompt style and stored as a
  per-browser override, with **Profile default** always available to clear it.
- **The model you are already on** — the composer's pending model is used when
  its adapter accepts it, then the Session's last route, then the profile
  default. The panel names the model and style that answered.
- **Contract-checked output** — a missing heading, a too-thin body, headings in
  `plain`, or a missing Role/Task/Goal label earns exactly one retry with the
  defect as the engine's diagnosis; an answer that still misses is shown, not
  hidden.
- **No half-written prompt** — drafts over 6,000 characters are refused, a hit
  output limit buys one larger budget then fails with `truncated`, one 90 s
  deadline covers every attempt, and nothing is written to the Session log.

## Demo

![Illustrative walkthrough: draft, optimize, structured prompt, Use](https://raw.githubusercontent.com/Stijnus/dsh-prompt-rewrite/main/docs/demo.gif?v=0.2.7)

<sub>Illustrative walkthrough · draft → structured prompt → Use. The live panel follows your session model and prompt style.</sub>

[Install](#install) · [Usage](#usage) · [How it works](#how-it-works) · [Changelog](CHANGELOG.md)

## Quick start

```sh
dsh plugin --profile web add dsh-prompt-rewrite
```

Restart the Harness (or refresh the Web UI). A ✨ **Optimize prompt** control appears next to the composer send button.

<sub>More from this suite: [Moodboard](https://github.com/Stijnus/dsh-moodboard) · [Composer Predictions](https://github.com/Stijnus/dsh-composer-predictions) · [Workspace Status](https://github.com/Stijnus/dsh-workspace-status) · [Workspace Studio](https://github.com/Stijnus/dsh-workspace-studio) · [Snippets](https://github.com/Stijnus/dsh-composer-snippets) · [Skills Studio](https://github.com/Stijnus/dsh-skills-studio) · [Rev Eng](https://github.com/Stijnus/dsh-rev-eng)</sub>

<sub>⭐ If this saves you a step, a star helps the next DSH user find it.</sub>

## Install

Requires Harness `>=0.4.0-rc.1 <0.5.0-0` and Node `>=22` (the rewrite engine's
own floor). The bundle targets the Web profile: the desktop app or the Web UI.

In the **DeepSeek Harness desktop app**: **Settings → Plugin Market**, then
install **Prompt Rewrite**. From a terminal with a DSH profile:

```sh
dsh plugin --profile <name> add dsh-prompt-rewrite
```

Then restart the Harness (or refresh the page for the Client half). The plugin
appears in Settings → Plugins as **Prompt Rewrite**.

### Market index

The Stijnus suite index that the desktop profile already reads lists this plugin
next to Composer Predictions:

- `https://raw.githubusercontent.com/Stijnus/dsh-composer-predictions/main/market-index.json`

This repository also publishes its own format-1 index, for a focused source:

- `https://raw.githubusercontent.com/Stijnus/dsh-prompt-rewrite/main/market-index.json`

Market sources are cached for 10 minutes per URL by the Host, so a newly
published version can take that long to appear in an open market panel.

> **Package name:** install `dsh-prompt-rewrite`. The unscoped npm name
> `dsh-prompt-optimizer` belongs to another author. The old scoped
> `@stijnus/dsh-prompt-optimizer` is no longer published on npm. The rewrite
> engine is
> [`oss-prompt-optimizer`](https://www.npmjs.com/package/oss-prompt-optimizer).

## Usage

1. Type a draft in the composer.
2. Click ✨ **Optimize prompt** — it is disabled while a rewrite is running or
   the draft is empty. Activating it from the keyboard moves focus into the
   panel it opens.
3. Watch the rewrite stream into the panel above the composer. The header badge
   names the model and style that actually answered.
4. **Use** replaces the draft and makes **Undo** primary; **Copy** keeps the
   result separately; **Close** leaves the draft untouched. **Use** waits while
   a message is being sent, and a composer that cannot replace text reports it
   instead of claiming success.

Applying replaces the whole draft with plain text, so `@file` reference chips
become their flattened text form; before you apply, the panel says how many
references are affected.

### Prompt styles

The rewritten prompt can take three shapes, chosen in **Settings → General →
Prompt style**:

| Style | Output |
| --- | --- |
| `plain` (default) | One continuous, heading-free prompt. |
| `sections` | `## Role` / `## Task` / `## Context` / `## Format` headings. |
| `role-task-goal` | `Role:` / `Task:` / `Goal:` labeled lines. |

The row stores a per-browser override and always offers **Profile default**,
which clears it again. A profile can set the default for everyone through the
plugin's `Config` (see [Configuration](#configuration)). The result panel names
the style that produced it.

On **My Plugins → Prompt Rewrite → Settings**, the same **Prompt style** row
appears in the bundle page's main column. Beside it, the right-hand **Version
information** rail shows a **Latest release** card below the native Current
version, Code source, and Package name facts: it compares the installed version
with the latest npm release, offers **Check again**, and links to a newer GitHub
release. It stays beside the settings instead of scrolling below the row. A
copy installed with `link:` is never replaced automatically — update its git
checkout or install the new release from npm. The Host asks npm (falling back
to npm's mainland mirror), caches a successful answer for five minutes, and
reports unpublished and unreachable states instead of failing the page;
**Check again** bypasses the cache.

### What the rewrite guarantees

- **Contract-checked output.** The answer is validated as plain / sectioned /
  role-task-goal: a missing heading, a too-thin body, or an output that ignored
  the requested shape is retried once with that defect as the engine's
  diagnosis. An answer that still misses is shown rather than hidden.
- **No cut-off prompt.** Hitting the output limit first earns one larger budget
  (1,600 → 3,200 tokens); if it still runs out the rewrite fails with
  `truncated` instead of offering a half-written prompt for **Use**.
- **No silent truncation.** Drafts over 6,000 characters are refused with a
  message, never rewritten from a prefix.
- **Chrome stripped.** One wrapping code fence and a leading "Here is the
  optimized prompt:" line are removed before the panel shows the answer.
- **Bounded.** One deadline (90 s by default, `timeoutMs` in `Config`) covers
  every attempt; a second rewrite of the same Session supersedes the first; a
  closed tab aborts the model call.

## 中文说明

发送前把草稿一键**改写为结构化提示词**，流式显示结果，可预览、可撤销，使用当前输入框选中的模型。

- 发送按钮旁的 ✨ **优化提示词** 把草稿改写为纯文本（默认）、分段或「角色·任务·目标」，在 **设置 → 通用 → 提示词形态** 中切换，该行始终提供 **配置文件默认** 用来清除覆盖值。
- 结果先校验再给出：形态不符会自动带上问题说明重试一次，仍不合格也会如实展示；触到输出上限会先扩容一次，仍不够则报错，不会把半截提示词交给你点「使用」。
- 草稿超过 6000 字符会被拒绝并提示，不会只改写前半段；引用芯片（`@文件`）在应用后会变成纯文本。
- 安装：**设置 → 插件市场 → `dsh-prompt-rewrite`**，或 `dsh plugin --profile web add dsh-prompt-rewrite`，然后重启 Harness（或刷新 Web 界面）。
- 改写会真实调用模型并可能产生费用，但不会写入会话日志，也不会自动发送草稿。

完整说明见 [README.zh-CN.md](./README.zh-CN.md)。

## How it works

- **Host half** — registers three same-origin, owner-only endpoints on the
  Harness web server: `POST /prompt-optimizer/optimize` streams SSE (`meta`,
  `reset`, `delta`, `done`, `error`), `GET /prompt-optimizer/defaults` reports
  the profile-configured style for the settings row, and
  `GET /prompt-optimizer/version` reports the latest npm release beside the
  running version for the rail card (`?refresh=1` bypasses its cache).
- A rewrite request carries the draft, the requested style, and the composer's
  pending route. The Host prepares the first route that accepts the call — the
  composer's model, then the Session's last route, then the profile default —
  and sends the `meta` event before any text.
- The draft is `$`-escaped before it reaches `buildOptimizePrompt()`: the engine
  splices it in with a string replacement, so `$'`, `` $` `` and `$&` in a draft
  (regex, `sed`, shell) would otherwise delete text, duplicate the prompt
  prefix, or inject the placeholder itself.
- The answer is validated with the engine's exported checks, retried once with a
  diagnosis, and streamed back. A second rewrite of the same Session aborts the
  first; a disconnect aborts the model call; one deadline covers every attempt.
- **Client half** — registers the ✨ control into `conversation.input.right`, the
  result panel into `conversation.input.dock`, the style row into
  `settings.general.item`, the same row as `plugins.bundle.config` for the My
  Plugins Settings tab, and the rail card as `plugins.bundle.settings` (mounted
  into `[data-plugin-detail="dsh-prompt-rewrite"] [data-package-info]` with a
  `react-dom` portal). It sends the draft, aborts superseded requests, follows
  the stream unless you scroll up, and replaces the draft only through the
  composer's `setDraft`.

### Where the rewrite logic lives

The plugin does not re-implement prompt rewriting; it imports the engine from
[`oss-prompt-optimizer`](https://www.npmjs.com/package/oss-prompt-optimizer).

| Layer | Module | Symbol |
| --- | --- | --- |
| Meta-prompt builder | `lib/meta.js` | `buildOptimizePrompt()` |
| System-prompt wrapper | `lib/prompt.js` | `buildOptimizeSystem()` |
| Rewrite executor | `lib/optimizer.js` | `PromptOptimizerService`, `optimize()` |
| Output validation | `lib/validate.js` | `REQUIRED_SECTIONS`, `hasValidSections()`, `truncateInput()` |

The engine's `exports` map exposes only the root, `./client`,
`./cordis.patch.yml`, and `./package.json`, so the supported import is
`import { buildOptimizePrompt, detectLanguage } from 'oss-prompt-optimizer'`.
Deep imports such as `lib/meta.js` fail with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
The engine is imported, not mounted, so no second ✨ control or settings panel
appears.

### Files

| File | Role |
| --- | --- |
| `index.js` | Host half: the three endpoints, owner guard, route resolution, validation and one retry, output-budget expansion, deadline, supersede and disconnect handling. |
| `client.js` | Browser half: `conversation.input.right` control, `conversation.input.dock` panel, `settings.general.item` row, `plugins.bundle.config` row, and the `plugins.bundle.settings` rail card. |
| `lib/version-check.js` | npm registry version helper: semver compare, registry fallback, and the cached probe used by `GET /prompt-optimizer/version`. |
| `cordis.patch.yml` | Inserts the `prompt-optimizer` Host row. |
| `locale/*.json` | Plugin Manager / Settings display metadata. |
| `icon.svg` | Original artwork. |

### UI layout notes

`conversation.input.dock` renders entries with **no** width wrapper, so a dock
entry that does not constrain itself becomes full-bleed. The panel adopts the
host's own dock geometry:

- `max-width: var(--dsh-chat-content-width, 920px)` — the inherited transcript /
  composer column (`clamp(680px, column * .64, 920px)`, user-draggable).
- `margin: 0 auto calc(0px - var(--dsh-composer-stack-gap, 6px) - 3px)` and
  top-only `border-radius` with no bottom border, so the panel merges into the
  composer card instead of floating above it.

After a draft is replaced, **Undo** becomes the primary action, the applied note
is an `aria-live` status region, and closing the panel does not clear the undo
backup.

## Configuration

Override the row in your profile's `cordis.patch.yml`:

```yaml
- id: prompt-optimizer
  name: 'dsh-prompt-rewrite'
  config:
    outputStyle: plain      # plain | sections | role-task-goal
    timeoutMs: 90000        # 100..600000 ms, covers every attempt
```

`outputStyle` is the profile default; an override saved in the style row wins
for requests from that browser. `timeoutMs` bounds the whole call, including the
validation retry and the one output-budget expansion.

## Privacy and limits

- The draft and the rewritten answer go to the configured model route, just
  like a normal turn. Nothing else leaves the machine.
- Rewriting consumes model tokens and may incur provider charges, even though it
  is not counted as a conversation turn and is not written to the Session log.
- Rewrites are suggestions: nothing is sent to the agent, and the draft changes
  only when you press **Use**.
- A failed or interrupted rewrite cannot be applied; the original draft stays
  editable, and only a completed result enables **Use**.
- The version card asks the npm registry for this package's latest version and
  sends nothing about your profile or drafts to it.
- Applying flattens `@file` reference chips into plain text; the panel says how
  many references are affected before you apply.
- Requires a compatible Harness build with `conversation.input.right`,
  `conversation.input.dock`, `settings.general.item`, `plugins.bundle.config`,
  `plugins.bundle.settings`, `ctx.connection` (the WebServer-supplied Peer, or
  `connection.admit()` on 0.2), `ctx.llm`, and `ctx.sessions`.

## Troubleshooting

The panel names why a rewrite did not land. Every message is prefixed with
**Optimization failed:**. The ones it can report, with what to do:

| Message after `Optimization failed:` | Cause and fix |
| --- | --- |
| This session is closed. Open a session and try again. | The Session stopped being live before the rewrite started. Reopen one and retry. |
| No model is available for this session yet. Send a message first. | The Session has no recorded route: send one message, or set a default in Settings → Models. |
| This draft is too long to rewrite. Shorten it and try again. | The draft exceeds 6,000 characters; the plugin never rewrites only a prefix. |
| The model returned no text. | The provider answered with an empty completion. Retry, or pick another model. |
| The rewrite stopped before it finished. | The stream ended without a terminal event (provider or proxy drop). Retry. |
| The model hit the output limit before finishing. Try a shorter draft. | Both attempts ran out of budget. Retry with a shorter draft. |
| The model call failed. | The provider ended the call without a usable error message. Retry, and check the Harness log if it repeats. |
| A newer rewrite replaced this one. | Another tab or window rewrote the same Session. |
| This browser is not signed in to the Harness. Reload the page and try again. | The browser lost its Harness session. |
| Only the Harness owner can rewrite prompts. | A non-owner peer called the route; rewrite from the owner's browser. |
| The Harness rejected the request. | The request was malformed, oversized, or not a JSON POST. Reload the page and retry. |
| The Harness sent a response this plugin cannot read. | A protocol mismatch (Host version drift). Reload the page; report it if it persists. |
| This composer cannot replace the draft. | The composer exposes no draft-replacement action (a Harness/plugin version mismatch). Reload the page; report it if it persists. |
| `HTTP <status>`, for example `HTTP 502` | The Host or a proxy failed before naming a reason. Check the Harness log. |

When a failure arrives as a bare status with no JSON reason, the panel maps the
codes it knows (401, 403, 405, 413, 415) to their own message and otherwise
shows `HTTP <status>`. Free-form text, such as a provider's error message or a
network failure, is shown after the prefix instead.

## Development

```sh
npm install
npm test
```

`npm test` runs `node --test`: Client render tests (module identity, slot
registrations, dock geometry, state transitions, style preference, failure
reasons, draft limits, the reference warning, **Use** gating, locale key parity,
the My Plugins Settings tab, and the right-rail version card with every check
state and **Check again**), version helper and route tests (semver compare,
registry fallback, cache and refresh, owner/405 enforcement), and Host
integration tests that stream a stubbed model call through the real route
handler: per-style output contracts, the one-shot validation retry, the
output-budget expansion, `$`-escape and chrome stripping, the deadline, a closed
tab, a superseded session, owner checks, and the composer route override.

### Local profile install

```sh
plugin_manager { action: "install_bundle", target: "<checkout>" }
```

`install_bundle` links a local directory (`link:`), so the profile's pnpm
install does not install this package's dependencies — Node resolves imports
from the plugin's real path. Run `npm install` in the checkout first, which
creates the local `node_modules/oss-prompt-optimizer` the Host half imports.
Harness packages used inside `oss-prompt-optimizer` (such as
`@deepseek-ai/cordis`) resolve from the DSH installation at runtime.

### Release

Releases are tag-driven: pushing `vX.Y.Z` runs
`.github/workflows/release.yml`, which checks the tag against `package.json`,
runs the tests, and publishes to npm with a provenance attestation. See
[RELEASING.md](RELEASING.md) for the one-time trusted-publishing setup.

#### Publishing fails with ENEEDAUTH

A maintainer error: npm refused to mint a publish token because no
trusted-publishing entry matched the OIDC claim. The tag and version are intact,
so repair the binding and re-run the workflow with `gh run rerun <run-id>`. See
[RELEASING.md](RELEASING.md#troubleshooting) for the checklist — usually the
binding still names the repository path from before a rename.

## Uninstall

Remove the bundle and refresh the page:

```sh
dsh plugin --profile <profile> remove dsh-prompt-rewrite
```

Rewrites write nothing to the Session log, so there is nothing to clean up. A
linked checkout stays on disk until you remove it.

## Changelog

See [CHANGELOG.md](https://github.com/Stijnus/dsh-prompt-rewrite/blob/main/CHANGELOG.md).

## Contributing

Issues and pull requests are welcome. For bug reports, include your Harness
version, plugin version, the prompt style in use, and the panel message; omit
drafts you do not want to share.

## More DSH plugins by Stijnus

Install any of these the same way: `dsh plugin add <name>`.

| Plugin | What it does |
| --- | --- |
| [`dsh-composer-predictions`](https://github.com/Stijnus/dsh-composer-predictions) | Tab autocomplete in the composer: next-message ghost text, inline draft continuation, candidate cycling. |
| [`dsh-composer-snippets`](https://github.com/Stijnus/dsh-composer-snippets) | Reusable prompt, command and example snippets, inserted from the `/` menu or a trigger word. |
| [`dsh-prompt-rewrite`](https://github.com/Stijnus/dsh-prompt-rewrite) | Rewrites the composer draft into a structured prompt, with a preview before it replaces anything. |
| [`dsh-workspace-studio`](https://github.com/Stijnus/dsh-workspace-studio) | Collapsible sidebar sections, a background AI organizer, and conversation moves between workspaces. |
| [`dsh-workspace-status`](https://github.com/Stijnus/dsh-workspace-status) | Status marks on workspace rows, a pinned-conversation section, and pinned-only notifications. |
| [`dsh-skills-studio`](https://github.com/Stijnus/dsh-skills-studio) | A Skills page in Settings: inspect what the registry serves, install, edit and validate `SKILL.md` files. |
| [`dsh-rev-eng`](https://github.com/Stijnus/dsh-rev-eng) | The REA and BAMA agent skill packs for reverse engineering apps and building native Mac apps. |
| [`dsh-moodboard`](https://github.com/Stijnus/dsh-moodboard) | Visual reference boards and pinned style guides the agent reads before it generates or restyles UI. |
| [`dsh-ds-kanban`](https://github.com/Stijnus/dsh-ds-kanban) | A live Kanban board over the sessions, goals and subagents Harness already tracks. |
| [`dsh-local-router`](https://github.com/Stijnus/dsh-local-router) | Local-first provider routing: cloud by default, a local model only when a rule matches. |

## License

MIT. The imported rewrite engine is MIT-licensed by its author
([seven282/oss-prompt-optimizer](https://github.com/seven282/oss-prompt-optimizer)).
