# Releasing

> **Shared release pipeline (current).** `.github/workflows/release.yml` is a
> thin caller of the reusable workflow in
> [`Stijnus/dsh-plugin-workflows`](https://github.com/Stijnus/dsh-plugin-workflows).
> A `v*` tag validates the tag, installs, typechecks/builds/tests, publishes to
> npm with provenance, creates the GitHub Release with the exact npm tarball and
> SHA-256, records the publish time in `market-index.json` (this repository and
> the suite index) and purges jsDelivr. **The market-index update is automatic**
> — no manual edit or commit is needed after npm confirms the version.
> `workflow_dispatch` is a dry run; set `sync_index=true` to refresh the indexes
> for an already published version. Trusted-publishing setup and the release
> steps below remain valid unless they mention a separate `github-release.yml`
> or a manual market-index update.

Releases are tag-driven. Pushing a `vX.Y.Z` tag runs the shared release
workflow, which validates the tag against `package.json`, installs
dependencies, runs the tests and optional checks, skips publishing when that
version already exists on the registry, publishes with
`npm publish --provenance --access public`, waits until the registry exposes
the new version, creates the GitHub Release and updates the market indexes.

The workflow authenticates with npm **trusted publishing** (OIDC), so no
`NPM_TOKEN` secret is stored in GitHub.

## One-time setup: trusted publishing

npm must be told which repository and workflow may publish this package. The
binding names the repository **path** literally, so it must be re-created
whenever the repository is renamed or transferred.

1. Open <https://www.npmjs.com/package/dsh-prompt-rewrite> → **Settings** →
   **Trusted publishing** and add a **GitHub Actions** publisher:
   - Organization or user: `Stijnus`
   - Repository: `dsh-prompt-rewrite`
   - Workflow filename: `release.yml` (the file name only, no path)
   - Environment: leave empty
   - Allowed actions: enable direct `npm publish`
2. Save, then cut a release inside the window: a configuration that has never
   published expires **48 hours** after it is created. Its first successful
   publish validates it and exempts it from expiry.
3. The same binding can be created from the CLI, which needs a 2FA assertion
   (security key or one-time password):

   ```sh
   npm trust github dsh-prompt-rewrite --file release.yml \
     --repo Stijnus/dsh-prompt-rewrite --allow-publish
   ```

   `npm trust list dsh-prompt-rewrite` prints the current bindings.

Until the binding exists, a tag for an unpublished version fails at the publish
step with `ENEEDAUTH`. No version is consumed by that failure: the tag can be
re-used once the binding is fixed.

### If the repository is renamed

The OIDC claim carries the repository's **current** path and npm compares it to
the configured string, so a rename or transfer silently breaks the binding. The
symptom is `npm error code ENEEDAUTH` in the `Publish` step while the tag and
version checks pass. Re-create the binding for the new path (web UI or
`npm trust github`), then re-run the failed workflow — the same tag publishes,
so no version is burned:

```sh
gh run rerun <run-id>
```

## Cutting a release

```sh
# 1. Land the change on main with tests green.
npm test

# 2. Bump the version and update CHANGELOG.md.
npm version minor --no-git-tag-version   # or patch / major
#    edit CHANGELOG.md: move "Unreleased" entries under the new version

# 3. Commit and tag.
git add -A
git commit -m "chore(release): v$(node -p "require('./package.json').version")"
git tag "v$(node -p "require('./package.json').version")"

# 4. Push the commit, then the tag; the tag push publishes.
git push origin main
git push origin "v$(node -p "require('./package.json').version")"
```

`npm version` is intentionally run with `--no-git-tag-version` so the version
bump is committed together with the changelog before the tag is created.

Push `main` and the tag separately, never with `--follow-tags`: that would push
unrelated local tags and blur the gated tag push that starts the publish.

## After publishing

- Verify the provenance names this repository and workflow, not just that an
  attestation exists:

  ```sh
  npm view dsh-prompt-rewrite@<version> dist.attestations
  curl -s "https://registry.npmjs.org/-/npm/v1/attestations/dsh-prompt-rewrite@<version>" \
    | jq '.attestations[].predicateType'
  ```

  Expect `https://slsa.dev/provenance/v1` whose predicate names
  `https://github.com/Stijnus/dsh-prompt-rewrite` and
  `.github/workflows/release.yml`.
- The shared workflow records the new version in the plugin and suite market
  indexes from the registry's exact publish time; no manual index commit is
  needed. Recover with a manual `sync_index=true` run if the index step failed.
- Announce in the DSH discussions thread if relevant.

## Troubleshooting

This file covers publishing. The panel errors a user can hit are listed in the
troubleshooting table, in [English](README.md#troubleshooting) or
[Chinese](README.zh-CN.md#故障排查).

### `ENEEDAUTH` at the publish step

```
npm error code ENEEDAUTH
npm error need auth This command requires you to be logged in to
npm error https://registry.npmjs.org/
```

npm refused to mint a publish token because no trusted-publishing entry matched
the OIDC claim. The tag and version are fine — the failure happens before
`npm publish` consumes the version — so repair the binding and re-run the
workflow. Check, in order:

- `npm trust list dsh-prompt-rewrite` (needs a 2FA assertion) shows the
  binding. An empty result, or a repository that is not
  `Stijnus/dsh-prompt-rewrite`, is the cause.
- The workflow filename is `release.yml`, the file name only, and it is the
  workflow that actually runs on the tag.
- A binding older than 48 hours that has never published has expired; recreate
  it and release inside the window.
- A renamed or transferred repository breaks a working binding (see [If the
  repository is renamed](#if-the-repository-is-renamed)); recreate it for the
  new path.

Then re-run the failed workflow (`gh run rerun <run-id>`); the same tag
publishes. Do not "fix" this with a local `npm publish`: it would consume the
version without provenance.

## Local profile install (development)

`install_bundle` links a local checkout, so the profile does not install this
package's dependencies. Run `npm install` in the checkout first; see the README.
