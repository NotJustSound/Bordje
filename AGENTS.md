# Agent instructions

Read this file and [docs/project-context.md](docs/project-context.md) before making changes.
Keep shared rules here, architecture facts in project context, and detailed
procedures in the linked guides; read those procedures when relevant to the task.

## Scope

The optional `Bordje-Cloud/` checkout is an independent private repository.
Keep public contracts here and server implementation there. Never import,
package or publish private files from the public build. Run Git commands,
checks and PRs separately for each repository.

Use Bordje filenames, settings and storage exclusively; do not add old-name
migration or compatibility. Board schema versions 2/3 remain supported.

Keep the board model independent of VS Code and React Flow. Canvas operations
must never create, modify or delete source files. Do not add scanning, source
generation, or integrated AI until requested. AI board edits may change file links
only when the user requests linking; targets must be existing workspace-contained
files. Linking never authorizes reading or modifying their contents.

Use Legend types to make meaningful visual roles clear. Match the number and detail
of types to the diagram: simple visuals may need only a few, while complex visuals
may benefit from subtypes that clarify distinct roles. Reuse equivalent roles and
avoid one-off types for APIs, classes or instances unless they express a useful
visual distinction.

Canvas Group frames are the only supported frame (`kind: "group"`, nested
`entries`, and layout shape `group`). Legacy containers and collapsed-frame data
are unsupported; do not add conversion or compatibility for them. Legend groups
and legacy `groupId` links do not define canvas frame membership.

Keep only implemented, active modules in user builds.
AI board edits use the shared revision-checked read/apply API, apply atomically
with native Undo and post-edit highlights, and never replace board JSON directly.
Compact context includes positions, Legend default sizes and dimension overrides,
exceptional connector sides and detected hugging. Detailed clearance is queried
for a bounded set of anchors.
Incremental AI placement and hugging insertion must not run ELK. AI connector
routing stays renderer-independent and preserves unrelated manual routes.
Tool responses use compact receipts/summaries; full before/after records stay in the
host and canvas. Optional visual inspection is scoped, revision checked, bounded by
readable resolution and byte/pixel limits, and never a default step for AI edits.
Set Up AI Tools replaces Bordje-owned skill folders and its Continue rule,
including custom copies; unrelated skills/rules remain untouched.
AI board creation uses exclusive workspace-contained file creation and returns an
open board handle. Legend reads include the complete catalog; replacement uses
validated catalog JSON, both revisions, explicit rename mappings and native Undo.
Removed types detach instances preserving appearance; nested/captured references
participate. Group-template definitions remain separate and are preserved.

## Development

- Use Node.js 22 and npm. Commit `package-lock.json`; use `npm ci` for a checkout.
- Add each user-facing change in a new, uniquely named `.changelog/<slug>.md`.
  Start with `Type: feat`, `fix`, `perf`, `change` or `breaking`, then a blank
  line and one short paragraph describing the benefit to users. These entries
  trigger publication. Keep developer details, tests, internal refactors, CI
  and documentation-only changes in Git history. Include release impact in PRs.
  Preview with `npm run changelog`. Leave
  `CHANGELOG.md` and published notes to the post-publication changelog PR.
- Follow [release versioning and board compatibility](docs/development.md#release-versioning-and-board-compatibility)
  when preparing releases: patch for small features/fixes, minor for larger
  compatible features, major for breaking changes. Preserve features within a
  major; ship required preceding-major converters in the first new-major release
  and retain them throughout its initial minor line. Release and schema versions
  are separate; do not convert unsupported prerelease formats.
- Keep TypeScript strict and extension activation small. Dispose VS Code resources
  through `context.subscriptions`.
- Use stable VS Code APIs and matching published `@types/vscode`. Keep the oldest
  empirically working minimum fixed, including during dependency refreshes;
  raise it only for a demonstrated requirement of a new implemented feature.
  Follow the [VS Code support policy](docs/development.md#vs-code-support-policy):
  `npm run test:compatibility` checks the minimum, then newer minors in order with
  matching types, builds and real extension-host tests until the first pass.
  Infrastructure failures are inconclusive. Update engine, types, lockfile, test
  default, CI and documentation together; test the minimum and current stable.
- Keep the extension host separate from any future UI or code-analysis modules.
- Add dependencies only for implemented work. Do not select a canvas/UI library
  merely to prepare for the long-term goal.
- Run `npm run check` and `npm test` for changes to the scaffold or runtime.
  For documentation-only edits, run `npm run format:check`.
- After every change, including documentation-only edits, run `npm run build` and
  `npm run package`. Report the VSIX path in `builds/` and any build failures.
  Keep generated outputs out of Git.
  For a clean-workspace handoff, move the VSIX outside the repository after
  validation and remove generated bundles, dependencies, test downloads and reports.
- Test behavior through the real extension host when changing VS Code integration.
  Explain any checks that could not run and why.
- Run `npm run test:browser` when changing canvas interactions. Bundle all webview
  assets locally; validate webview messages and file paths in the extension host.
- Before performance-affecting changes, capture an unmodified fixed baseline.
  Follow the [performance review workflow](docs/benchmarks/canvas-performance.md),
  comparing repeated candidates with `BORDJE_PERF_BASELINE` and
  `npm run test:performance`. Report absolute/percentage costs, noise, affected
  interactions, feature value/complexity, optimization options and an evidenced
  accept/optimize/defer recommendation. The user or AI judges the tradeoff;
  neither functional success nor a universal regression threshold accepts it.
  Never replace the baseline silently with a slower run.

## Git

- Follow [CONTRIBUTING.md](CONTRIBUTING.md): short-lived branches, focused commits,
  reviewable diffs, and a working `main` branch.
- Inspect `git status` before editing; preserve unrelated user changes.
- Start independent tasks from freshly fetched `origin/main`, never another
  unfinished branch. Use separate Git worktrees for simultaneous local tasks.
  Earlier PR checks can continue while the next task starts.
- Keep checkouts, worktrees and everything needed to resume a task on persistent
  storage. Create worktrees beside the main checkout (for example,
  `../bordje-<task>`). If that location requires permission, request it.
  Never use `/tmp` or another temporary directory for active work. Only use
  temporary storage for disposable files that can be regenerated.
- For [optional worktree cleanup](docs/development.md#optional-linux-worktree-cleanup),
  use `npm run cleanup:worktrees` to preview. Preserve local evidence and lock
  worktrees needed after merge. Never force cleanup or bypass skipped checks.
- Before final validation, fetch `origin/main` again and merge any new commits
  into the task branch. Resolve clear conflicts preserving both changes and
  ask about incompatible requirements. Validate the combined result again
  after any later conflict resolution or sync.
- Always use Git. After required checks, review the diff and automatically commit
  task-related changes unless the user asks not to commit. Do not ask for routine
  confirmation. Report the commit hash and any checks that could not run.
- Stage explicit paths. Never commit dependencies, build outputs, test downloads,
  credentials, or local environment files.
- By default, after local checks pass, verify the destination and push only
  the task branch. Open or reuse a PR to `main` with the change summary,
  validation and `Closes #<number>` for a resolved issue. Return its link and
  current check status without waiting for CI. Honor local-only or no-PR requests.
- Leave the PR open for the user to decide when to merge. Never enqueue,
  enable auto-merge, merge or publish without a separate explicit request.
  Never rewrite shared history, force-push shared branches or push to `main`.

## Context maintenance

- Update `docs/project-context.md` when scope, architecture, workflow, or important
  decisions change. Keep it factual and concise, not a transcript.
- Update this file when enduring development conventions change.
- Record deferred decisions without treating them as approved work.
- Add nested `AGENTS.md` files only when a directory needs distinct instructions.
