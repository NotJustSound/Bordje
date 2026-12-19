# Contributing

Use Node.js 22 (`nvm use`, if you use nvm), then run `npm ci`.

## Git workflow

Keep `main` working. Start each independent change from the latest remote
`main`, even when another pull request is still in CI.

```sh
git fetch origin main
git switch --no-track -c feat/describe-the-change origin/main
```

Use `feat/`, `fix/`, `chore/`, or `docs/` branch prefixes. Review `git diff`, stage
specific paths, and make small commits with messages such as
`chore: scaffold extension development environment` or `feat: add board command`.
Commit lockfile changes alongside dependency changes.

Agents follow [AGENTS.md](AGENTS.md) for validation, commits and PR creation.

For simultaneous local tasks, create a sibling worktree on persistent storage
in place of the switch command. Temporary directories such as `/tmp` can be
cleared at restart, taking uncommitted edits with them.

```sh
git worktree add --no-track -b feat/describe-the-change ../bordje-change origin/main
cd ../bordje-change
npm ci
```

Keep files needed to resume the task in the worktree. Use its Git-ignored
`.local/` directory for private notes and benchmark baselines. After a restart,
run `git worktree list` to find the task directory and resume there.

Before final validation, fetch again on the topic branch. If `origin/main`
has advanced, save your work, merge from a clean working tree and restore
any saved edits. Resolve conflicts on the topic branch, preserving both
changes. Clarify incompatible requirements before choosing one behavior.

```sh
git fetch origin main
git merge origin/main
```

Run the applicable checks on the combined result before requesting review
and repeat them after any subsequent sync or conflict resolution.

```sh
npm run check
npm test
npm run package
git diff --check
```

Push only the topic branch and open or reuse a pull request targeting `main`.
Describe the behavior and validation. Include `Closes #<number>` for the
issue it resolves. Agents hand the open PR to the user for the merge decision.
Do not force-push shared branches.

### Merging a reviewed change

Both VS Code checks and the separate Canvas and package check must pass before
merging. Squash merge each logical change. When the
[merge queue](docs/development.md#merge-queue) is enabled, the maintainer
queues the approved PR. GitHub checks it against the latest `main`
and earlier queued changes. If a conflict removes it from the queue, sync,
resolve, retest and push the fix before requeuing.
Report vulnerabilities through [the security policy](SECURITY.md).

## Development conventions

Use `npm run format` before committing. Keep changes scoped to the current milestone.
Add tests for meaningful behavior and keep documentation accurate. Update
`docs/project-context.md` when decisions or project structure change.

Once publishing is enabled, every successful push to `main` ships a release.
For user-facing changes, add a new file such as `.changelog/rename-board.md`
in the same PR. Use a unique filename with letters, digits, hyphens or
underscores and write Markdown bullets without a version heading. Keep
published notes unchanged. Run `npm run changelog` to preview
`builds/CHANGELOG.md` with a full Git checkout and release tags. Follow the
[release versioning and board compatibility policy](docs/development.md#release-versioning-and-board-compatibility).

Generated files, dependencies, test downloads, VSIX files, and secrets stay out of
Git. There are no automatically installed Git hooks; run the checks locally, and CI
will run them on pull requests, merge groups and pushes to `main`. Use the CI
workflow's **Run workflow** button for branches without a pull request, after
the workflow is available on `main`.
