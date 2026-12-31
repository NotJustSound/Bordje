# Project context

Bordje is a local brainstorming and diagramming canvas for VS Code and desktop
browsers. Users draw shapes, text, sticky notes, images and Group frames,
define reusable Legend types,
and connect objects with explicit relationships. The model has no predefined code
or domain types.

## Repository starting point

The README introduces the extension and repository and provides a short quick
start. `docs/user-guide.md` is the feature manual; `docs/ai-setup.md` covers AI
client setup and troubleshooting; `docs/development.md` covers building, testing
and architecture. All three guides ship in the VSIX. The README's `ai-tools`
anchor remains the entry point for the extension's Setup help action.

Bordje is licensed under Apache License, Version 2.0 (`LICENSE.txt`). Third-party
components retain their own licences; production packaging validates
`THIRD_PARTY_NOTICES.md` against bundled inputs. User-created content remains the
user's. The repository is [NotJustSound/Bordje](https://github.com/NotJustSound/Bordje).
The owner manages visibility, branch protection and the Marketplace publisher.

## Architecture and boundaries

- `src/board`: renderer-independent document model, validation, operations,
  placement, routing, context and protocol contracts. The public model entry point
  composes document types and queries, visuals, validation, frame membership and
  mutations from `src/board/model/`.
- `src/host`: VS Code integration, custom editor, native document edits,
  revision checks and file containment. Image import/export lives in `images/`
  and external AI setup and bridge integration live in `ai/`.
- `src/webview`: the React entry point mounts the providers and canvas. The
  `canvas/` folder coordinates board state and gestures. `objects/` and
  `connections/` own their renderers. `toolbars/`, `legend/` and `settings/`
  own editing surfaces and reuse inputs from `controls/`. Shape artwork and
  picking live in `shapes/`, and image capture and export live in `images/`.
  Feature styles are bundled locally in the order listed by `style.css`.
- `src/webview/standalone` hosts the same canvas in one offline HTML file.
  A browser-only build injects a local implementation of the webview message
  API. It validates boards and embedded Legends in memory without JSON
  round-trips, caches serialized text lazily, skips redundant read-only
  publishes, tracks revisions and bounded Undo/Redo in memory (50 entries and
  a 32 MiB estimated-byte cap, retaining at least one undo step), and downloads
  a copy on request. Over HTTP(S) it restores one IndexedDB draft before
  publishing the initial board and saves committed changes, including Undo/Redo.
  Local files skip storage. This host has no workspace access or MCP bridge.
- `src/mcp`: stdio server connected to authenticated local extension hosts.
- `src/cli`: explicit layout CLI; it writes results to stdout.
- `src/test`: domain and real extension-host tests. `tests/browser`: Playwright
  interaction tests and a separate performance harness.

Board schema versions 2 and 3 remain supported; new boards use version 3.
`.bordje.json` documents separate meaning (`nodes`, `edges`) from presentation
(`layout`). Stable UUIDs identify objects and connectors. See
[board-format.md](board-format.md) for the format and [AGENTS.md](../AGENTS.md)
for scope, compatibility and mutation rules.

Board-local Legends contain ordinary types and separate group-template definitions;
both can share independently ordered Legend sections. The board stores this
organization outside the ordinary type catalog. Canvas and type properties use
floating editors, with the same canvas toolbars for single and bulk edits. Mixed selections switch between object and relationship tabs. Object icon
overrides inherit from linked types by default. The webview bundles its emoji
search data locally. Group frames and group types share fill and outline controls,
independent opacity and theme-aware automatic contrast on either side.

Both hosts use the board model’s applyOperations for selection edits. Independent
property changes share one working board and validation pass. Edits involving
templates, repeated targets, structural changes or dependent resizing retain
ordered application.

The VS Code host validates webview messages and owns mutations through native document
edits with Undo/Redo. `BoardDocument` caches the current text, validated board
and embedded Legend by `TextDocument.version` and promotes pending validated
writes without reparsing. `WorkspaceFiles` caches the workspace root realpath;
`ImageAssetCache`, `ShapeLibraries` and `ProjectLegends` reuse stat- or
version-verified data with watcher, write and configuration invalidation.
`BoardEditor` shares in-flight state preparation across split views, deduplicates
linked-file checks and per-panel message delivery, and omits unchanged
`imageAssets` and `shapeLibrary` payloads on subsequent `state` messages.
Explicit image import creates bounded, validated immutable managed assets;
ordinary edits never write or delete them.
Pasting screenshots and image files uses the same importer as the file picker.
Pasting web images stores HTTPS links, probing natural dimensions (with HTML
dimension attributes as fallback) to size the initial frame to the image's
aspect ratio. The webview loads them automatically when
they enter the viewport or are captured for image export, embedding
CORS-accessible remote images in PNG and JPG captures. The host resolves only
managed image paths.
User-requested image export writes only to validated destinations.
A linked object can store a line and/or literal text in `fileTarget`. Only
opening the link in VS Code resolves the location against the current document.
Settings auto-save validated edits through host intents. The dialog keeps a separate
Undo history for successful settings changes.
The drawing toolbar and its preview use the same validated order. The
`toolbarShapes` setting accepts a full layout or shapes within the default controls.
The toolbar renames a board through a revision-checked native workspace edit.
It moves the local board within its folder without overwriting an existing file
and updates the stored board name.

New ordinary objects and new Legend types default to Auto height, using their
configured default height as the minimum. Stored layouts and existing Legend
definitions without an explicit mode retain fixed sizing.
Automatic text sizing preserves configured minimum width/height separately from
actual geometry. Numeric size fields edit the minimum for Auto axes; text may grow
and shrink above it. Type-following axes use Legend dimensions as their minimum.
Empty or whitespace-only body text reserves no text line; visible type labels,
icons and file links still contribute to fitting. Dragging resize handles fixes
changed axes.
Fixed-size objects keep their full text stack vertically centered in the shape's
text area when cramped, with text visible above the artwork and beyond the
object bounds. Body text supports left, center and right alignment and positive
integer pixel sizes. Existing named sizes retain their pixel values.

## External AI assistance

Context copy, bundled agent skills and MCP board editing are supported.
Model configuration stays with the user's external client.
Shared MCP instructions and board-editing guidance use short keyword or phrase
labels, put deeper explanation in object comments, and use Legend types to make
meaningful visual roles clear. Type count and detail match diagram complexity:
simple visuals may need only a few types, while complex visuals may benefit from
subtypes that clarify distinct roles. Equivalent roles should reuse types; avoid
one-off types for APIs, classes or instances unless they express a useful visual
distinction.

The shared board API implements the AI editing rules in [AGENTS.md](../AGENTS.md).
Highlight dismissal is shared by the host session, so hidden/recreated views do
not restore dismissed highlights. New spaced placements centre-align unless a
local row/column establishes another alignment. Automatic connector sides prefer
the dominant centre displacement in board units, falling back when blocked.
Clear facing AI connections use the canvas automatic elbow, including shortened
approaches in narrow gaps. Obstacle detours retain explicit bends.
Exact positions and explicit sides remain authoritative. ELK runs only for
explicit layout commands.

Each canvas reconciles host snapshots by stable ID. Metadata-only updates reuse
graph geometry. Controlled selection, measurements and gesture previews stay
separate from the host snapshot. The canvas also derives lazy ID, frame-hierarchy,
object-to-connection adjacency, spatial R-tree and axis-aligned snap indexes from
the runtime graph to speed up dragging, snapping, selection, hit-testing and
moving routes without modifying board snapshots or adding idle pan/zoom work.
Relationships subscribe to their own shared lane within the cached routing pass.

On boards with at least 200 objects and connections combined, the canvas
keeps React Flow wrappers, handles, route and label registrations for the full
graph. It culls artwork outside a 240 px viewport margin that expands
when zoomed out. Image capture and gallery previews render the complete diagram.

Display-only connection bundling coordinates opposite branches at each junction
with one rounding radius. Small through-line corrections continue straight beyond
the fan-out before adjusting position when the outgoing leg has room; saved routes
and endpoints remain unchanged. Lane alignment, segment clustering, arrow tip
grouping and label sharing/collision checks use indexed lookups, skipping
pairwise local-search setup on mega-corridors that would exceed the search
budget. Per-edge band and label registries notify only changed edges, update
isolated bundle components incrementally, keep bundling-disabled edges off the
band registry, and omit empty `<defs>` elements. Transparent label gaps clip
connector `M`/`L`/`A` paths geometrically via `label-gap.ts` instead of per-edge
SVG `<mask>` layers (exposing `data-label-gap` for inspection), and bundled
pointer picking uses a lazy `SpatialIndex` plus tracked hover state.

MCP exposes board discovery/creation, board and section reads, Legend reads and
replacement, placement inspection, edits and optional `view_board` inspection.
Compact reads include text, comments, relationships, types (including unused
group types), membership and file references alongside the geometry described in
AGENTS.md. `read_legend` also returns group-type styling and starting template
compositions so AI edits can create, assign and populate typed groups while
preserving links to shared Legend styling. Protocol details are in
[ai-board-editing.md](ai-board-editing.md) and
[compact-context-language.md](compact-context-language.md).

**Bordje: Set Up AI Tools** (`bordje.setupAiTools`) is the single setup command.
It offers a client picker, installs skills and configures MCP for
Codex, Copilot, Claude Code, Cursor and Antigravity. Continue installs skills and
a rule with manual connection guidance. Multi-root workspaces also prompt for the
project; cancelling either picker leaves setup unchanged. Rerunning refreshes the
selected client under the replacement rules in AGENTS.md. Setup keeps machine
paths local and preserves unrelated configuration. See [ai-setup.md](ai-setup.md)
and the bundled skills.

## Development and validation

The default extension ID is `NotJustSound.bordje`. Public releases start at 1.0.0.
The manifest and lockfile hold the release series. The MCP server and extension
tests read identity and version information from the manifest. The pinned
minimum VS Code/API types are 1.82.0.

AGENTS.md owns shared development and validation rules; CONTRIBUTING.md describes
the Git workflow. Read [development.md](development.md) for build/test procedures,
release versioning or VS Code compatibility work, and
[benchmarks/canvas-performance.md](benchmarks/canvas-performance.md) before
performance-affecting work.

Independent branches start from freshly fetched `origin/main` and integrate
upstream changes before final validation. Simultaneous tasks use persistent
sibling worktrees so unfinished edits survive restarts. Agents push validated
topic branches and open PRs by default. The user decides when to merge.
Optional Linux worktree cleanup checks inactivity, local state and merged PR tips
before removing sibling checkouts. See [development.md](development.md#optional-linux-worktree-cleanup).
CI checks pull requests and GitHub
merge groups before release. The [merge queue](development.md#merge-queue)
requires separate repository configuration.

CI reports release impact from unpublished notes. Known documentation-only
changes and published note cleanup get formatting and changelog validation
when no release is pending. Other changes run full checks.
CI runs minimum and stable VS Code tests in separate jobs, alongside a Canvas
and package job checking sources, packaging the extension and testing development
and production browser bundles. With the `MARKETPLACE_PUBLISHER` repository
variable set, passing pushes to `main` with unpublished notes publish the tested VSIX via Trusted
Publishing. CI derives patch numbers from release tags and tags the published
commit without writing a version commit. The root `CHANGELOG.md`
holds release history. Packaging groups typed `.changelog/*.md` entries into
`builds/CHANGELOG.md` for the VSIX. After tagging, CI updates a rolling
changelog PR branch with that file and removes processed entries. See [release setup](development.md#marketplace-publishing).

## Deferred work

Scanning, source generation, integrated AI, custom fields, alignment commands,
MCP selection auto-arrangement, connector styling syntax and shared group-template
editing through MCP require separate work.

## Cloud boundary

The optional ignored `Bordje-Cloud/` checkout has independent Git history and
tooling. The hosted editor checks the same-origin session API on bordje.dev at
startup and on return to the tab. GitHub, Google and Microsoft sign-in runs in
a compact popup or separate tab that requests closure after success. Board ownership follows a stable account ID. Account settings keep all three
branded provider controls visible after sign-in, showing disabled controls
with a temporary unavailability notice if linking cannot be loaded. Providers
link after verification of both identities, and existing accounts merge only
after explicit confirmation within the 100-board limit with atomic transfer and
revocation of absorbed sessions. Unlinking revokes sessions for that method.
Signing in alone leaves the draft local. New boards and the first signed-in
edit of an ordinary draft create cloud boards. A quota fallback stays local
via an IndexedDB flag stored with the draft. Offline HTML skips authentication.
VS Code optionally pairs through a browser code and stores its own session in SecretStorage.
The Explorer view opens account-scoped `bordje-cloud:` documents through a virtual
filesystem and the existing text editor. Saved edits reach the workspace's private
extension cache before synchronization. The hosted and extension
clients share snapshot validation and request semantics in `src/board/cloud.ts`.
Cloud file links and AI access use the linked `*.bordje.url` file's workspace
folder when available, or a single local workspace folder. `*.bordje.url` files
store only a canonical board URL (`https://bordje.dev/?board=<id>`) with no
tokens or mutable metadata; Bordje registers a dedicated language icon,
`FileDecorationProvider` badge, custom editor and
`vscode://NotJustSound.bordje/board/<boardId>` URI handler for opening them as
live `bordje-cloud:` documents, plus convert-to-cloud, create-link and
convert-to-local commands. See `docs/cloud.md` for the session contract
and board API. The hosted top bar opens the Account settings tab and a Boards
dialog with local actions and a private gallery. Visible cards render one at a
time in a separate read-only React Flow tree using the image inspector.
Preview images stay in memory by revision and clear on account changes.
The gallery uses same-origin snapshots with conditional writes. A private
board link requires sign-in. Missing and inaccessible boards show the same
permission screen. Access requests return a uniform 202. Owners manage requests, blocks, revocable read/write share links and viewer or
editor grants in Share. Only owned boards count toward the 100-board count
limit and separate pooled 100 MiB storage allowance (with a 10 MiB technical
limit per board; canonical UTF-8 JSON bytes including embedded images). Both clients use `src/board/live.ts` for authorized live snapshots,
presence, field leases, ordered pending edits and author-scoped history.
`live-fields.ts` defines the v1 field contract. Canvas drafts stay local.
The clients clear revoked views and isolate unconfirmed editor input from
shared snapshots. AI submission checks the cloud revision captured at read
time before applying a single confirmed native edit.
Cloud edits bypass the guest draft. The browser keeps pending work in localStorage
keyed by account, board and editing session. The standalone host swaps back to
the guest document when leaving a cloud board. On a homepage visit the hosted
editor checks the last cloud board and account IDs in localStorage against
the session and requests a fresh snapshot. Explicit links take priority.
Pending copies can be recovered or individually dismissed in Boards.
A conflict requires an explicit copy or reload.
Browser image imports embed a bounded base64 PNG on the object. Private
snapshots, local downloads, recovery and duplicates carry their own bytes
within the existing upload limit. HTTPS image links remain text.
The separate `--local-account` standalone build targets loopback for testing.
The public checkout builds and tests independently.
Account deletion removes cloud boards and revokes all sessions for every linked identity.
The hosted header uses session display names and optional inline raster avatars.
Account settings request the current board count on demand and after membership changes.
The hosted privacy policy is embedded in the editor and opens directly at `/?privacy`.
