# Changelog

## Unreleased

## 0.2.13 — 2027-01-01

### Fixed

- **My Plugins → Latest release:** the Host version route now reads the installed
  `package.json` version on every request instead of the version captured when the
  Host module loaded, and a cached npm answer re-evaluates the status when that
  version changes. A version bump in a linked checkout — or a release published
  without reloading the plugin — no longer shows **Update available** for a copy
  that is already current.

## 0.2.12 — 2027-01-01

### Added

- **My Plugins → Prompt Rewrite → Settings** now shows the same **Prompt style**
  row as Settings → General, backed by the same browser override and
  `/prompt-optimizer/defaults` read.
- **Latest release** in the plugin page's right-hand **Version information**
  rail (below the native Current version, Code source and Package name facts)
  compares the installed version with the latest npm release, shows the latest
  version and the time of the last check, links to a newer GitHub release, and
  has **Check again**. It stays beside the settings row instead of scrolling
  below it; the card is mounted into the rail with a React portal because DSH
  exposes no slot inside that rail. The Host route
  `GET /prompt-optimizer/version` reads the npm registry (with npm's mainland
  mirror as fallback), caches a successful answer for five minutes, and reports
  unpublished and unreachable states instead of failing the page.
  `?refresh=1` bypasses the cache.

## 0.2.11 — 2026-12-29

### Changed

- Support DeepSeek Harness 0.4.0-rc.1: `engines.dsh` now accepts
  `>=0.4.0-rc.1 <0.5.0-0`; the plugin loads on 0.4.0-rc.1 and all 54 tests pass
  with the locked dependencies.

## 0.2.10 — 2026-12-13

### Fixed

- The rewrite no longer fails with `prepared LLM call config changed before
  adapter dispatch`. The sampling temperature is now part of the prepared call
  config instead of being added at dispatch: the host binds one resolved config
  to a prepared call and rejects any drift, so the extra `temperature` field
  made every optimization fail on DSH 0.3. A regression test enforces the host's
  config-equality contract.

## 0.2.9 — 2026-12-13

### Fixed

- Rewriting works on DSH 0.3 again. The route used to call
  `ctx.connection.admit()` for every request; on 0.3 Connection re-routes the
  nested `connection.authentication` service through the caller's Context, so
  the call threw `cannot get property "connection.authentication" without
  inject` and every Optimize attempt failed with that text. The Host now uses
  the Peer WebServer already admitted for the `required` exact route and only
  falls back to `connection.admit()` on DSH 0.2, whose handlers receive no
  Peer. Both the rewrite and the defaults endpoint are covered by tests.

## 0.2.8 — 2026-12-13

### Fixed

- `engines.dsh` now allows the 0.3 release line (`>=0.2.1-rc.3 <0.4.0-0`), so the
  plugin loads on DSH 0.3.0-rc.1 instead of being refused as incompatible and
  left unusable.

## 0.2.7 — 2026-12-12

### Added

- The answer is validated against the requested style before it is offered. A
  missing heading, a too-thin body, headings in `plain`, or a missing
  Role/Task/Goal label earns exactly one retry, with the defect passed to the
  engine as its diagnosis; an answer that still misses is shown, not hidden.
- Hitting the output limit gets one larger budget (1 600 → 3 200 tokens) instead
  of being presented as a complete prompt; a second hit fails with `truncated`.
- The composer's pending model is sent with the request and used when the
  adapter accepts it, falling back to the session's last route and then the
  profile default — the panel names the model that actually answered.
- Per-session single flight: a newer rewrite supersedes the older one instead of
  racing two panels, a closed tab aborts the model call, and a disabled plugin
  aborts whatever it still had running.
- `Config.timeoutMs` (default 90 000) bounds the whole call including retries.
- A rewrite over reference chips warns how many become plain text when applied.
- The finished answer is announced to screen readers, and a keyboard-triggered
  rewrite moves focus into the panel.
- The style row offers **Profile default**, which clears a browser override, and
  says so when the profile default cannot be read.

### Fixed

- A failed rewrite now reports the reason the Host sent. The endpoint answers
  pre-flight failures with JSON (`session-not-live`, `no-route`, `forbidden`,
  validation errors) and the panel only decoded the SSE stream, so every one of
  them was displayed as `empty-output`. Known reasons are localized in English
  and Chinese; unrecognised provider text passes through trimmed.
- A draft containing `$` replacement patterns no longer corrupts the
  meta-prompt. `buildOptimizePrompt()` splices the draft in with
  `String.prototype.replace`, so `$'` deleted text, `` $` `` duplicated the whole
  prompt prefix into the instruction, and `$&` injected the placeholder itself.
- A deadline reports `timeout` instead of ending the stream with no event, which
  the panel could only describe as `unfinished`.
- Drafts over 6 000 characters are refused before the request instead of being
  silently rewritten from a prefix and replacing the whole draft on **Use**.
- **Use** replaces the draft only through `setDraft`; the insert-at-caret
  fallback is gone, the button waits while the composer is sending, and a
  composer that cannot replace text reports it instead of claiming success.
- Escape no longer makes an applied rewrite unrecoverable. Every popover in the
  app listens for Escape on `document`, so dismissing one also closed this panel
  and dropped the undo backup; the panel now only takes an Escape that is raised
  inside it once a draft has been replaced, and closing no longer clears the
  backup.
- A failed **Copy** says so instead of silently not changing.
- The result panel keeps the host's menu surface (backdrop blur, 16 px radius)
  and the composer control matches the host's controls: borderless, with a hover
  fill and a visible focus ring, and a spinner that actually animates.
- The panel's client namespace and slot cell ids are `dsh-prompt-rewrite` /
  `prompt-rewrite`, so a loaded upstream engine client can no longer collide
  with this one's dictionaries or replace its entries.
- The defaults endpoint answers in its JSON shape even when a service is
  missing, and an empty provider/model pair is no longer accepted as a route.

### Release

- The first 0.2.7 publish failed in CI with `ENEEDAUTH`: the repository had been
  renamed, but npm's trusted publisher still named its previous path
  (`Stijnus/dsh-prompt-optimizer`), so the OIDC claim never matched and npm
  minted no publish token. It is now bound to `Stijnus/dsh-prompt-rewrite` and
  `.github/workflows/release.yml`; re-running the same tagged workflow
  published, and the artifact carries SLSA v1 provenance naming the new
  repository. Neither the tag nor the version changed. The checklist for this
  error is in [RELEASING.md](RELEASING.md#troubleshooting); the panel messages
  are listed in the [README troubleshooting table](README.md#troubleshooting)
  ([中文](README.zh-CN.md#故障排查)).

## 0.2.6 — 2026-12-05

### Changed

- Call the plugin "Prompt Rewrite" wherever it is shown. The npm package has
  been `dsh-prompt-rewrite` since 0.2.2, but the Settings row, the composer
  control's labels, the icon's accessible name, the market feed entry and the
  source banners still said "Prompt Optimizer", disagreeing with npm and with
  the plugin market listing.
- Drop the upstream engine's brand from the locale and market descriptions.
  `package.json` and the README still name `oss-prompt-optimizer`. No route,
  plugin id or stored preference key changed.

## 0.2.5 — 2026-10-28

### Changed

- Replaced the timed, one-time "star the suite" overlay prompt with a quiet,
  user-initiated star link in the plugin's own UI. It never interrupts or
  auto-opens; it links to the Stijnus DSH plugin suite on GitHub.

## 0.2.4 — 2026-10-28

### Added

- A one-time, dismissible "star the suite" prompt in the app overlay links to
  the five Stijnus plugin repositories. It shows at most once per browser and
  the whole suite shares the marker, so installing all five cannot stack five
  prompts.

## 0.2.3 — 2026-10-25

### Changed

- Advertise a catalog category so plugin markets place it under UI instead of guessing.

## 0.2.2 — 2026-10-25

### Changed

- Renamed the npm package from `@stijnus/dsh-prompt-optimizer` to `dsh-prompt-rewrite`: the unscoped
  `dsh-prompt-optimizer` name belongs to a different author on npm. The bundle
  row, client plugin id and install command changed with it; the old scoped name
  is deprecated. The saved output-style key and the `oss-prompt-optimizer`
  rewrite engine are unchanged, so existing preferences keep working.

## 0.2.1 — 2026-10-25

- Incomplete streams are reported as errors and cannot replace the draft.
- Cancelled requests cannot overwrite a newer optimization request.
- Regression tests cover interrupted streams and Use/Undo draft preservation.

## 0.2.0 — 2026-10-25

### Added

- `outputStyle` setting: choose how the rewritten prompt is shaped.
  - `plain` (default) — one continuous, heading-free prompt.
  - `sections` — `## Role` / `## Task` / `## Context` / `## Format` headings.
  - `role-task-goal` — `Role:` / `Task:` / `Goal:` labeled lines.
- Settings → General row ("Prompt style") that stores a per-browser override.
- Host `Config` schema so a profile can set the default in `cordis.patch.yml`.
- `GET /prompt-optimizer/defaults` reports the effective profile default, so the
  settings row reflects config before the user overrides it.
- The result dock names the style that produced the rewrite, next to the model.

## 0.1.0 — 2026-10-25

### Added

- Composer ✨ control (`conversation.input.right`) that rewrites the current
  draft and a non-modal result dock (`conversation.input.dock`) with
  Use / Undo / Copy / Close.
- Host half: `POST /prompt-optimizer/optimize` streaming SSE
  (`meta` / `delta` / `done` / `error`), owner-only admission, session route
  resolution, 90 s deadline, disconnect abort.
- Reuses the `oss-prompt-optimizer` rewrite engine (`buildOptimizePrompt`,
  `detectLanguage`) instead of re-implementing prompt rewriting; the engine is
  imported but not mounted, so no duplicate control or settings page appears.
- English and Chinese UI strings and plugin inventory metadata; original icon.
- Panel adopts the host dock geometry (`--dsh-chat-content-width`, composer
  stack tuck, top-only radius) so it aligns with the composer column, and makes
  Undo the primary action after a draft is replaced.
