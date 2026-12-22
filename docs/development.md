# Developer guide

For drawing and editing boards, see the [user guide](user-guide.md). For connecting
an AI client, see the [AI setup guide](ai-setup.md).

For the [standalone browser build](#standalone-browser-build) you only need Node.js 22.14+ within Node 22 and npm.
Extension development also requires Git and VS Code 1.82.0+.

```sh
npm ci
code .
```

Run `npm run build`, then launch a separate Extension Development Host:

```sh
code --extensionDevelopmentPath="$PWD"
```

Open a project folder there and run **Bordje: New Board**. Use `npm run watch`
for ongoing bundling, then reload the development host to load changes. This
runs from the checkout without a version bump or VSIX install.

| Command                           | Purpose                                               |
| --------------------------------- | ----------------------------------------------------- |
| `npm run build`                   | Type-check and bundle extension and webview           |
| `npm run watch`                   | Watch both bundles                                    |
| `npm run check`                   | Type-check, lint, and check formatting                |
| `npm test`                        | Domain, filesystem, and extension-host tests          |
| `npm run test:compatibility`      | Check the minimum; try newer versions if needed       |
| `npm run test:browser:production` | Browser interactions against the production bundle    |
| `npm run test:browser`            | Browser interactions with a simulated host            |
| `npm run perf:boards`             | Generate three deterministic stress boards            |
| `npm run test:performance`        | Measure and compare canvas loading and pan/zoom costs |
| `npm run package`                 | Check and package a production VSIX                   |

Extension tests download VS Code 1.82.0 on first use and launch an isolated
workspace and user profile for each version. They need a graphical display;
headless Linux can use
`xvfb-run -a npm test`. Use `VSCODE_TEST_VERSION=stable npm test` for current stable.
Browser tests require `npx playwright install chromium`; an existing Chromium can
be selected with `BORDJE_CHROMIUM_PATH=/path/to/chrome npm run test:browser`.
CI first validates release notes and reports the number still unpublished.
With no pending notes, changes confined to Markdown under `docs/` or the root
README, AGENTS, CONTRIBUTING, SECURITY and CHANGELOG Markdown files get
formatting checks in **Canvas and package**. This includes removing published
notes alongside their changelog update. Both VS Code jobs report the skip
under their usual names. Mixed changes, unknown paths, manual runs and any
pending release get full validation.

Full CI runs extension-host tests on minimum and stable VS Code, plus browser tests
against both development and production bundles.
It runs on pull requests, merge groups and pushes to `main`, with a manual trigger for other
branches once the workflow is on `main`. The **VS Code 1.82.0** and **VS Code stable**
jobs run extension-host tests. A separate **Canvas and package** job runs browser
tests against the development bundle, checks sources and packages the production
extension, then tests the production canvas. All three jobs run in parallel; a
failure in one does not cancel the others. Require all three checks in branch
protection, updating any previously required matrix check names. Repository files
do not update live GitHub settings.

See [canvas performance benchmarks](benchmarks/canvas-performance.md) for
repeatable object, connection and mixed workloads, fixed before-feature baselines,
and the required cost-versus-benefit review. Timing increases are reported for
user/AI evaluation; a passing test does not automatically accept their cost.

The package command creates `builds/bordje-<version>.vsix`, creating the ignored
`builds/` folder if needed. Intermediate JavaScript/CSS bundles stay in `dist/`.
Use **Extensions: Install
from VSIX…** to install it locally. Use the Extension Development Host for everyday
work. Local builds use the release series version and default publisher in
`package.json`. See [Marketplace publishing](#marketplace-publishing) for CI builds. Bordje is licensed under the
[Apache License, Version 2.0](../LICENSE.txt). Third-party components
retain their own licences; see [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
Boards and other user-created content remain yours.

Run `npm run notices` after dependency changes, review the generated notices, and
commit them. Production packaging rejects stale notices.

## Standalone browser build

With Node.js 22 and npm, run the following from the repository root.

```sh
npm ci
npm run build:standalone
```

Open `builds/bordje.html` directly in Chromium. The file includes the canvas,
styles, layout engine, emoji data and licences. It can be copied to another
machine without a server or Node.js. The Canvas and package CI job saves the
tested HTML as a separate `bordje-standalone` artifact. The VSIX excludes it.

### Why a browser host

The canvas already exchanges typed messages with its host, and the board model,
Legend operations and layout engine run without VS Code. A local HTML file lets
someone try Bordje with a browser and a board. A native desktop wrapper would
also need installers and platform-specific distribution. The same HTML runs
on bordje.dev and directly from disk.

The standalone build injects the browser implementation of `acquireVsCodeApi`.
It checks each intent and its revision, validates the resulting board, and keeps
up to 50 Undo steps per open document. Opening a board remounts the canvas and
clears history. Settings last until reload. Downloads use browser controls, so
the app cannot confirm whether a download finished or overwrite an open file
automatically. Browser permissions govern clipboard access.

On HTTP(S), the standalone host reads one serialized board from IndexedDB
before sending the first canvas state. It validates the board and embedded
Legend just as it does on Open. Edits, Undo, Redo and Open write the draft.
New clears it. A committed draft allows the tab to close while preserving
the replacement prompt for work without a downloaded copy. Opening the HTML
via a `file:` URL skips IndexedDB.

The file picker supplies only the chosen JSON. Boards using external Legends or
custom shapes can look different, and managed images show placeholders.
References remain in the document. Any future support for workspace assets
would need an explicit way to select them and validate their paths and contents.

Both browser test scripts build the single-file app and run
the offline and hosted tests. Playwright serves the built HTML locally at an
intercepted HTTPS URL for draft tests, including a Chromium profile restart.
For a focused run, build the HTML first, then run `npx playwright test tests/browser/standalone`.

## Release versioning and board compatibility

Bordje starts its public release history at **1.0.0**. Versions have three
components, `major.minor.patch`, with the following project rules:

| Change                                                                 | Version example             | Compatibility requirement                                                                                     |
| ---------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Small feature additions and fixes                                      | `1.0.0` → `1.0.1` (`1.0.x`) | Preserve all existing features and supported boards.                                                          |
| Larger feature additions                                               | `1.0.1` → `1.1.0` (`1.x.0`) | Preserve all existing features and supported boards; reset the patch component.                               |
| Breaking changes, including substantial feature replacement or removal | `1.3.2` → `2.0.0` (`x.0.0`) | Include board converters in the first release of the new major version; reset the minor and patch components. |

Every release within a major version must continue to support all features from
earlier releases in that major version. Feature removal or incompatible changes
require a new major version.

The first release of each new major version must include converters for all board
formats supported by the preceding major version wherever the format or stored
features change. Conversion must preserve existing board content and relationships
and translate replaced features into their supported replacements, so upgrading
does not break boards. This will typically be a conversion of the `.bordje.json`
format. Keep those converters available throughout the new major's initial minor
line (`2.0.x`, for example); users must not need to install `2.0.0` first.
For example, upgrading from `1.3.2` directly to `2.0.1` must convert supported
boards saved by Bordje 1.x to the format used by Bordje 2.x when needed.

Extension release versions and board schema versions are separate. Bordje 1.0.0
supports board schema versions 2 and 3; new boards use schema version 3. This policy
governs future public releases and does not add converters for unsupported
prerelease formats.

Keep the checked-in version at the start of the series (`major.minor.0`).
For a new minor or major series, update the version in `package.json` and both
root versions in `package-lock.json` in the feature PR. The MCP server reads
the manifest version at build time.

### Release notes

The root [CHANGELOG.md](../CHANGELOG.md) records published versions. For
each user-facing change add one [typed entry](../CONTRIBUTING.md#development-conventions)
under `.changelog/`. Use a new filename and keep published entries intact
until CI removes them. The type controls the heading only. Choose the release
series separately under the versioning policy above.

Both `npm run changelog` and `npm run package` require a full checkout with
release tags. Run `git fetch --tags` to refresh them. Both commands generate
`builds/CHANGELOG.md` without changing tracked files. Local previews include
untracked notes and predict the next version. The local VSIX keeps the series
version. Marketplace packaging uses the prepared version for both the manifest
and the changelog. Without pending entries the preview keeps published history
and adds no new version.

After publication and tagging, **Record published changelog** takes the same
Markdown file from the tested VSIX artifact and updates
`automation/release-changelog`. This branch is reserved for CI. It removes
only entries that still match the released snapshot, preserving later changes
on `main`. CI opens or updates one PR. Review it and squash merge through the
normal queue. Recording published entries creates no release of its own.
If another release ships first, packaging uses the tags since the latest
heading to keep each outstanding entry under its original version.

The job needs permission to push the automation branch and open PRs.
If organization policy blocks PR creation with the built-in token, the job
summary links to a prefilled comparison for opening the PR manually. To
automate this step an administrator can enable PR creation for Actions or
configure an approved repository-scoped `CHANGELOG_PR_TOKEN` secret with
read access to contents and write access to pull requests. The optional
token is used only for the PR step. GitHub may ask a maintainer to approve
CI runs for PRs created with the built-in token.

A failed build or publication leaves entries pending. If only changelog
recording fails, rerun that job. It reuses the saved artifact and skips
superseded or already recorded releases. Never republish to repair the log.

## Merge queue

First merge the [CI workflow](../.github/workflows/ci.yml) with its
`merge_group` trigger into `main`. In **Settings → Rules → Rulesets → Protect Main**,
require a pull request and add **VS Code 1.82.0**, **VS Code stable** and
**Canvas and package** from GitHub Actions as required status checks.
Publishing and tagging run only for releases.

Enable **Require merge queue** for `main`. Turn off **Require branches to be
up to date before merging** when enabling the queue. The
[queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)
tests temporary combinations with the latest target branch and earlier entries.

Use **Squash** and keep **Only merge non-failing pull requests** enabled.
Start with build concurrency **2** and a **45-minute** status check timeout
to allow for runner delays beyond the 30-minute job limits. Set both merge
limits to **1** to keep one PR per push and release. Leave the wait time at
its default because one PR already meets the minimum.

## Marketplace publishing

The [CI workflow](../.github/workflows/ci.yml) builds and tests without
publishing until a repository administrator enables releases. To set up:

1. Register a [Marketplace publisher](https://marketplace.visualstudio.com/manage).
   Prefer `NotJustSound` if available. The ID becomes part of the installed
   extension ID. Keep the same publisher after launch.
2. In GitHub, create the `marketplace` environment and restrict deployments to
   the `main` branch. Require pull requests and the three CI checks on `main`.
   Allow Actions to create release tags. Make the repository public before
   launch so Marketplace visitors can load the README screenshot and guides.
3. In the publisher's **Trusted Publishing** settings, create a policy for owner
   `NotJustSound`, repository `Bordje`, workflow `ci.yml` and environment
   `marketplace`. See [Microsoft's instructions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing).
   The publish job uses a short-lived OIDC credential. No token secret is needed.
4. Under **Settings → Secrets and variables → Actions → Variables**, set the
   repository variable `MARKETPLACE_PUBLISHER` to the registered ID. This enables
   releases and overrides the default publisher for release builds. Remove the
   variable to pause publishing.
5. A push to `main` with unpublished notes triggers a release. To retry from
   an existing commit with pending notes,
   use **Actions → CI → Run workflow**, select `main` and check **Publish**.
   Pull requests and ordinary manual runs only validate the change.

Automatic and manual publishing both require an unpublished user-facing note.
CI excludes entries already shipped in tagged releases, including those awaiting
cleanup. A pending note from a failed or paused release still triggers full
validation and publication on the next eligible push, even for a docs change.
Internal merges without pending notes leave the version unchanged.
Squash merge each PR to keep one commit per change. CI reads the highest
`vX.Y.Z` tag, updates the runner's manifest and lockfile, and tests both editor
versions and both browser bundles. The publish job uploads the exact VSIX from
**Canvas and package**. A separate job tags that commit after publication.
Reserve `vX.Y.Z` tags for this workflow. The checked-in files stay at the series
version, so use the workflow artifact for the published build.

Rerunning the latest tagged commit skips publication. Older commits cannot
publish over a newer release. If publication succeeds but tagging fails, pause
releases and rerun the failed tag job before merging again. Verify the tag
points to the published commit before resuming.

## VS Code support policy

Bordje supports the oldest stable VS Code release demonstrated to build and pass
its real extension-host suite with matching published `@types/vscode`. The minimum
stays fixed across releases. Time passing, a new VS Code release or the age of an
IDE fork does not justify raising it. Raise it only when a new implemented feature
requires newer APIs or runtimes; record the reason and validate the new boundary.
Dependency refreshes must preserve compatibility with the pinned minimum.

The boundary verified on 4 December 2026 on Linux x64 is **1.82.0**: all 458
extension-host tests pass, including the repeated boundary run. Version 1.81.0
consistently fails 298 tests, including board edits
that require `structuredClone`; its embedded Node 16 also lacks
`server.closeAllConnections`. Version 1.82 embeds Node 18.15 and Electron 25
(Chromium 114), which are the extension and webview bundle targets. Development
and the standalone layout/MCP tools still require Node 22. The target adjustment
produced byte-identical extension/webview bundles. VS Code 1.107.0 and current
stable (1.149.0) also pass all 458 tests.

Normal feature development keeps the pinned minimum. Run the normal checks locally
and open a PR so CI tests the minimum and stable versions. Investigate a failure
and preserve compatibility where possible. If a new feature requires a higher
minimum, run `npm run test:compatibility` (or use `xvfb-run -a` on headless Linux)
on that branch. The command first checks the current minimum. If it passes, it
stops and recommends keeping it. If it fails, the command tries every newer
published stable minor with matching API types in ascending order, stopping at the
first pass and repeating that candidate before recommending an increase. It does
not change version references automatically. If every candidate fails, investigate
the feature or tests rather than selecting the newest release by default.
The original downward search established 1.82.0 once; ongoing checks never search
below the supported minimum.

Each probe uses a disposable checkout, matching API types, the full build and the
full extension-host suite, including live webview tests.
Missing matching types exclude a release from the candidate set. Download,
launcher, display and harness failures stop the search as inconclusive; they do
not establish a compatibility boundary. Logs and a JSON report are written to
`.vscode-test/compatibility/search/`; the real manifest and dependencies stay unchanged.
Use `npm run test:compatibility -- --version=1.107.0` to reproduce a single
version; its report is saved separately under `probe-1.107.0/`. Each run uses
its own test workspaces and profiles while sharing downloaded editor binaries.
The command requires network access and enough disk space for downloaded editors.

The manifest is a VS Code API compatibility declaration. Passing stock VS Code
checks makes older IDE forks installable when they report a supported API version;
it does not certify every fork's behavior. Reproduce fork-specific issues in that
IDE when reported.

When changing the minimum, update `engines.vscode` and the exact `@types/vscode`
version in `package.json`, regenerate `package-lock.json`, update the default in
`.vscode-test.mjs`, the CI matrix and job names, and bundle
targets if the embedded runtimes change. Keep requirements and project context
aligned.
Run checks and real extension-host tests against both the pinned minimum and
current stable. If branch protection is active, update its required check name
alongside the matrix so it cannot wait for an obsolete job. Repository files do not update live GitHub settings.

## Architecture

```text
src/board/       Pure document model, validation, operations, message contracts
src/host/        VS Code custom editor, revision control, filesystem boundary
src/webview/     React and React Flow canvas; browser-only bundle
src/test/        Domain and real extension-host tests
tests/browser/   Playwright interaction tests
schemas/         Bundled schemas for boards and project legends
```

The domain format is independent of the renderer. The host owns mutations and
validates webview messages. VS Code's text document supplies save, undo/redo, and
recovery. Dependencies are pinned and all webview assets are bundled locally.

See [CONTRIBUTING.md](../CONTRIBUTING.md) and
[project context](project-context.md) for conventions and deferred decisions.

## Optional Linux worktree cleanup

Run `npm run cleanup:worktrees` to preview the current repository. Add
`-- --apply` to remove eligible sibling `bordje-*` worktrees with Git,
keeping local branches. Requires GNU find, lsof and authenticated GitHub
CLI access. Only conventionally named topic branches with an exact matching
merged PR into main and no open PR qualify. The script skips locked and
detached trees, local changes, ongoing Git operations, activity in the last
72 hours (file and HEAD log timestamps), and open files reported by lsof
for the current user. Failed checks preserve the worktree.

Treat node_modules, .vscode-test, test-results, compiled JS/CSS in dist and
out, and standard packages in builds as disposable. Other ignored content,
including .local, blocks removal. Move evidence you want to keep outside the
worktree. An editor can hold a buffer without an open file descriptor.
Use `git worktree lock <path>` to retain a checkout and unlock it when done.

For a primary checkout at ~/Dev/Bordje with Node 22 at /usr/bin/node,
install a stable copy independent of the current branch. Adjust the service
paths first for other installations. Repeat installation after script updates.

```sh
install -Dm644 tools/cleanup-worktrees.mjs ~/.local/lib/bordje/cleanup-worktrees.mjs
install -Dm644 -t ~/.config/systemd/user tools/systemd/bordje-cleanup.{service,timer}
systemctl --user daemon-reload
systemctl --user enable --now bordje-cleanup.timer
```

The timer runs daily at 04:00 local time and catches up on missed runs.
Inspect logs with `journalctl --user -u bordje-cleanup.service` or stop future
runs with `systemctl --user disable --now bordje-cleanup.timer`.
