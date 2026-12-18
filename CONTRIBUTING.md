# Contributing

Use Node.js 22 (`nvm use`, if you use nvm), then run `npm ci`.

## Git workflow

Keep `main` working. Start each focused change on a short-lived branch:

```sh
git switch main
# Once a remote is configured:
git pull --ff-only
git switch -c feat/describe-the-change
```

Use `feat/`, `fix/`, `chore/`, or `docs/` branch prefixes. Review `git diff`, stage
specific paths, and make small commits with messages such as
`chore: scaffold extension development environment` or `feat: add board command`.
Commit lockfile changes alongside dependency changes.

Agents also follow [AGENTS.md](AGENTS.md) for automatic local commits and validation.

Before requesting review:

```sh
npm run check
npm test
npm run package
git diff --check
```

Open a pull request when a remote is available. Describe the behavior and validation,
and squash merge a single logical change. Do not force-push shared branches.
Both VS Code checks and the separate Canvas and package check must pass before
merging. Repository administrators configure branch protection on the new
repository; committed workflows do not enable it.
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
will run them on pull requests and pushes to `main` in GitHub. Use the CI
workflow's **Run workflow** button for branches without a pull request, after
the workflow is available on `main`.
