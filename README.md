# dsh-prompt-rewrite

[![npm](https://img.shields.io/npm/v/dsh-prompt-rewrite?label=npm&color=blue)](https://www.npmjs.com/package/dsh-prompt-rewrite)
[![npm provenance](https://img.shields.io/badge/npm%20provenance-SLSA%20v1-brightgreen)](https://www.npmjs.com/package/dsh-prompt-rewrite)
[![test](https://github.com/Stijnus/dsh-prompt-rewrite/actions/workflows/test.yml/badge.svg)](https://github.com/Stijnus/dsh-prompt-rewrite/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/dsh-prompt-rewrite)](LICENSE)

[English](./README.md) · [中文](./README.zh-CN.md)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin that
optimizes the prompt you are about to send.

It adds a ✨ **Optimize prompt** control next to the composer send button.
Clicking it rewrites the current draft into a structured prompt and streams the
result into a panel above the composer, with **Use**, **Undo**, **Copy**, and
**Close**. Nothing is sent to the agent; the draft is only replaced when you
click **Use**, and **Use** waits while a message is being sent. Reference chips
(`@file`) and quote blocks in the draft become plain text when a rewrite is
applied; the panel says how many chips are affected.

It runs on the model the composer is set to use: the panel shows which model and
style actually answered. When that model is no longer mounted, the rewrite falls
back to the session's last route and then to the profile default. It never writes
to the Session log.

### Prompt style

The rewritten prompt can take three shapes, chosen in **Settings → General →
Prompt style**:

| Style | Output |
| --- | --- |
| `plain` (default) | One continuous, heading-free prompt. |
| `sections` | `## Role` / `## Task` / `## Context` / `## Format` headings. |
| `role-task-goal` | `Role:` / `Task:` / `Goal:` labeled lines. |

The row stores a per-browser override and always offers **Profile default**,
which clears it again. A profile can set the default for everyone through the
plugin's `Config`:

```yaml
- id: prompt-optimizer
  name: 'dsh-prompt-rewrite'
  config:
    outputStyle: sections
    timeoutMs: 120000
```

Until the row is changed it follows that profile default; an override in the row
wins for requests from that browser. The result panel names the style that
produced it.

### What the rewrite guarantees

- **Contract-checked output.** The answer is validated as plain / sectioned /
  role-task-goal: a missing heading, a too-thin body, or an output that ignored
  the requested shape is retried once with that defect as the engine's
  diagnosis. An answer that still misses is shown rather than hidden.
- **No cut-off prompt.** Hitting the output limit first earns one larger budget;
  if it still runs out the rewrite fails with `truncated` instead of offering a
  half-written prompt for **Use**.
- **No silent truncation.** Drafts over 6 000 characters are refused with a
  message, never rewritten from a prefix.
- **Chrome stripped.** One wrapping code fence and a leading "Here is the
  optimized prompt:" line are removed before the panel shows the answer.
- **Bounded.** One deadline (90 s by default, `timeoutMs` in `Config`) covers
  every attempt; a second rewrite of the same session supersedes the first; a
  closed tab aborts the model call.

> **Package name:** install `dsh-prompt-rewrite`. The unscoped npm name
> `dsh-prompt-optimizer` belongs to another author, and the old scoped
> `@stijnus/dsh-prompt-optimizer` points here. The rewrite engine is
> [`oss-prompt-optimizer`](https://www.npmjs.com/package/oss-prompt-optimizer).

[Install](#quick-start) · [Local walkthrough](#try-a-rewrite) · [Prompt styles](#prompt-style) · [Troubleshooting](#troubleshooting) · [Implementation](#where-the-rewrite-logic-lives)

## Try a rewrite

After installation, enter a draft such as “Build a task list for my team” and click **Optimize prompt**. Review the completed result, choose **Use** to replace the draft, or **Copy** to keep it separately. **Undo** restores the draft captured when you clicked Use.

This is a suggested local walkthrough, not a recorded demo. Output depends on your session’s model and selected prompt style. Rewriting calls the model and may incur provider charges; it does not send the rewritten draft as a conversation turn.

## Quick start

```sh
dsh plugin --profile web add dsh-prompt-rewrite
```

Restart the Harness (or refresh the Web UI). A ✨ **Optimize prompt** control appears next to the composer send button.

<sub>More from this suite: [Moodboard](https://github.com/Stijnus/dsh-moodboard) · [Composer Predictions](https://github.com/Stijnus/dsh-composer-predictions) · [Move to Workspace](https://github.com/Stijnus/dsh-move-to-workspace) · [Workspace Status](https://github.com/Stijnus/dsh-workspace-status) · [Prompt Rewrite](https://github.com/Stijnus/dsh-prompt-rewrite)</sub>

<sub>⭐ If this saves you a step, a star helps the next DSH user find it.</sub>

## Install

```sh
dsh plugin --profile web add dsh-prompt-rewrite
```

Then restart the Harness (or refresh the page for the Client half). The plugin
appears in Settings → Plugins as **Prompt Rewrite**.

Desktop: install it from **Settings → Plugin Market** instead; the command above
writes the `web` profile.

Compatibility: DSH `>=0.2.1-rc.3 <0.3.0-0`, Node `>=22` (the rewrite engine's
own floor).

## Market

The plugin is listed in the Stijnus market index that the desktop profile already
reads, so it appears in Settings → Plugin Market next to Composer Predictions:

- `https://raw.githubusercontent.com/Stijnus/dsh-composer-predictions/main/market-index.json`

This repository also publishes its own format-1 index, for anyone who wants a
focused source:

- `https://raw.githubusercontent.com/Stijnus/dsh-prompt-rewrite/main/market-index.json`

Market sources are cached for 10 minutes per URL by the Host, so a newly
published version can take that long to show up in an open market panel.

## Where the rewrite logic lives

This plugin does **not** re-implement prompt rewriting. It imports the
engine from the published
[`oss-prompt-optimizer`](https://www.npmjs.com/package/oss-prompt-optimizer)
package.

| Layer | Module | Symbol |
| --- | --- | --- |
| Meta-prompt builder | `oss-prompt-optimizer/lib/meta.js` | `buildOptimizePrompt(input, language, extraInstructions, examples, outputStyle, metaLanguage, diagnosis, templates, context, taskType, maxOutputTokens, profile, level, builtinExamples, compact, sceneRefEnabled)` |
| Template data | `oss-prompt-optimizer/lib/templates.js` | `META_PROMPT`, `META_PROMPT_EN`, `DEFAULT_TEMPLATES` |
| System-prompt wrapper | `oss-prompt-optimizer/lib/prompt.js` | `buildOptimizeSystem(ctx, input, outputLanguage, diagnosis, profile)` |
| Rewrite executor (full service) | `oss-prompt-optimizer/lib/optimizer.js` | `class PromptOptimizerService`, `optimize(rawInput, options)` |
| Output validation | `oss-prompt-optimizer/lib/validate.js` | `REQUIRED_SECTIONS`, `hasValidSections`, `truncateInput`, … |

Those files sit behind the package's `exports` map, which only exposes the root,
`./client`, `./cordis.patch.yml`, and `./package.json`. The root re-exports the
functions this plugin needs, so the supported import is:

```js
import { buildOptimizePrompt, detectLanguage } from 'oss-prompt-optimizer'
```

`index.js` builds the meta-prompt with
`buildOptimizePrompt(draft, 'auto', …, outputStyle, metaLanguage, diagnosis)`,
sends the short user turn `"请严格按上述要求，只输出优化后的提示词。"` /
`"Follow the instructions above and output only the optimized prompt."`,
validates the answer with the engine's exported checks (`hasValidSections`,
`hasSubstantialContent`, `REQUIRED_SECTIONS`), and streams it back over SSE:
`meta`, then `delta`* and, on a retried attempt, a `reset` before that attempt's
first delta, then `done` / `error`. That mirrors the upstream
`PromptOptimizerService.optimize()` call shape — but the upstream service itself
is **not** mounted, so this plugin owns its own route, validation loop,
deadline, and SSE framing, and no second ✨ control or settings panel appears.

The draft is `$`-escaped before it reaches `buildOptimizePrompt()`: the engine
splices it in with a *string* replacement, so `$'`, `` $` `` and `$&` in a draft
(regex, `sed`, shell) would otherwise delete text, duplicate the prompt prefix,
or inject the placeholder itself.

Those defaults match upstream: `outputLanguage: 'auto'` (no forced-language
line, the rewrite follows the draft) and `outputStyle: 'plain'` (a heading-free
prompt body, which is what the composer holds).

> Deep imports such as `oss-prompt-optimizer/lib/meta.js` are blocked by the
> package `exports` map (`ERR_PACKAGE_PATH_NOT_EXPORTED`). If a future release
> removes the root re-exports, add an `exports` entry upstream or vendor
> `lib/meta.js` + `lib/templates.js` into this package.

## Files

| File | Role |
| --- | --- |
| `index.js` | Host half: `POST /prompt-optimizer/optimize` (SSE), owner guard, route resolution, validation + one retry, output-budget expansion, deadline, supersede/disconnect handling. |
| `client.js` | Browser half: `conversation.input.right` control and `conversation.input.dock` panel. |
| `cordis.patch.yml` | Inserts the `prompt-optimizer` Host row. |
| `locale/en.json`, `locale/zh.json` | Plugin Manager / Settings display metadata. |
| `icon.svg` | Original artwork. |

## UI layout notes

`conversation.input.dock` renders entries with **no** width wrapper, so a dock
entry that does not constrain itself becomes full-bleed. The panel adopts the
host's own dock geometry:

- `max-width: var(--dsh-chat-content-width, 920px)` — the inherited transcript /
  composer column (`clamp(680px, column * .64, 920px)`, user-draggable).
- `margin: 0 auto calc(0px - var(--dsh-composer-stack-gap, 6px) - 3px)` and
  top-only `border-radius` with no bottom border, so the panel merges into the
  composer card instead of floating above it.

After a draft is replaced, **Undo** becomes the primary action and the applied
note is an `aria-live` status region.

## Troubleshooting

The panel names why a rewrite did not land. Every message is prefixed with
**Optimization failed:**. The ones it can report, with what to do:

| Message after `Optimization failed:` | Cause and fix |
| --- | --- |
| This session is closed. Open a session and try again. | The Session stopped being live before the rewrite started. Reopen one and retry. |
| No model is available for this session yet. Send a message first. | The Session has no recorded route: send one message, or set a default in Settings → Models. |
| This draft is too long to rewrite. Shorten it and try again. | The draft exceeds 6 000 characters; the plugin never rewrites only a prefix. |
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

Applying a rewrite replaces `@file` chips and quote blocks with their plain-text
form; the panel says how many chips are affected before you apply. A rewrite
that is slow or times out is bounded by `Config.timeoutMs` (default 90 s), which
a profile can raise.

### Publishing fails with `ENEEDAUTH`

A maintainer error: npm refused to mint a publish token because no
trusted-publishing entry matched the OIDC claim. The tag and version are intact,
so repair the binding and re-run the workflow with `gh run rerun <run-id>`. See
[RELEASING.md](RELEASING.md#troubleshooting) for the checklist — usually the
binding still names the repository path from before a rename.

## Development

```sh
npm install
npm test
```

`npm test` runs the Client render tests (module format, slot registrations,
dock geometry, state transitions, failure reasons, draft limits) and Host
integration tests that stream a stubbed model call through the real route
handler: per-style output contracts, the one-shot validation retry, the
output-budget expansion, the `$`-escape and chrome stripping, the deadline, a
closed tab, a superseded session, and the composer route override.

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

## Release

Releases are tag-driven: pushing `vX.Y.Z` runs
`.github/workflows/release.yml`, which checks the tag against `package.json`,
runs the tests, and publishes to npm with a provenance attestation. See
[RELEASING.md](RELEASING.md) for the one-time trusted-publishing setup.

## License

MIT. The imported rewrite engine is MIT-licensed by its author
([seven282/oss-prompt-optimizer](https://github.com/seven282/oss-prompt-optimizer)).

Interrupted or failed rewrites cannot be applied. The original draft remains editable; only a completed result enables Use. Undo restores the draft captured when Use was clicked.
