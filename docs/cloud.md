# Private cloud boards

Read the [privacy policy](https://bordje.dev/?privacy) in Account before or after signing in.

Open **Account** and choose GitHub, Google or Microsoft (including personal
Outlook.com accounts). Each unlinked sign-in creates its own account, even with a matching email address. Authorize Bordje in
the sign-in window. It closes automatically when the browser allows it.
If it stays open, close it to return to the editor. Signing in alone leaves the browser draft on this device.
The standalone editor, offline HTML and VS Code work without an account.

To use the same boards with another provider, open **Account → Sign-in methods**.
All three providers (GitHub, Google and Microsoft) remain visible after
sign-in, showing your current identity alongside **Link** and **Unlink**
actions. Choose **Link** to verify your current sign-in first, then choose the
new account in the popup. Each linked method has full access to the same
boards. You can link one identity per provider. If linking cannot be loaded,
Account keeps the provider buttons visible in a disabled state and explains
that linking is temporarily unavailable.

If the chosen identity already owns another Bordje account, the popup asks
you to explicitly confirm merging it into your current account — including when
one library is empty. The confirmation shows each account, its board count, the
combined total, the surviving profile and every sign-in method that will gain
access. Incompatible provider combinations (such as both accounts holding an
identity for the same provider) and combined libraries over the 100-board limit
are blocked with an explanation without deleting or moving boards. Confirming
rechecks ownership, conflicts and quota atomically, preserves board IDs and
contents, transfers all sign-in methods, and signs out stale sessions for the
absorbed account. Cancelling leaves both accounts unchanged.

**Unlink** ends all sessions established through that method, including VS Code
connections. If you unlink the current method, sign back in with a remaining
one. You must keep at least one method. Signing in separately with an unlinked
identity starts a new library.

1. Choose **Boards** → **New board**. Guests start a browser draft. Signed-in
   users get an untitled cloud board immediately. At the board limit, choose
   whether to start a local-only board instead. It stays local across reloads.
   Cancel to keep the current board open.
   The first signed-in edit to a regular draft or an opened file creates a private
   cloud copy. To upload without editing, use **Save browser draft to cloud**.
   Copies include embedded Legends, comments and link paths. Linked files stay on
   your device.
2. Double-click the title to rename. Edits, Undo and Redo autosave online.
   Wait for the asterisk in the browser tab to disappear before switching devices.
   Sign in with the same account
   and open the board from **Boards** or its bookmarked URL. A link alone does
   not grant access to anyone else.
3. Recently edited boards appear first. Right-click a card or use its three-dot
   button to rename, share (for owned boards), duplicate, download, open in a new tab or delete that board.
   **Duplicate** copies the last online version into your own account. **Save local copy** downloads
   the current document, including pending edits. Signing out restores the browser draft.

When you return to [bordje.dev](https://bordje.dev), Bordje reopens the last
cloud board you opened in this browser if you’re still signed in to the same
account and have access. This loads the saved version. You can review unsaved
copies in **Boards**. If you switched back to a local board or the cloud board
is unavailable, Bordje opens your browser draft. An explicit board or share
link takes priority.

## Sharing private boards

New cloud boards are private. Opening another user's `/?board={boardId}` link
requires signing in and shows **Permission required to view board** without
revealing the title, contents or whether the board exists. Signed-in visitors
can choose **Request permission** to ask the owner for view access.

Choose **Share** in the top bar or **Share…** on a board card to copy
the link, create direct share links and review requests. Under **Share links**,
open the eye or pencil dropdown and choose **Can view** or **Can edit**.
Click **Create share link**, then use the copy icon beside the URL
(`/?board={boardId}#share={token}`). Copy it before closing Share or creating
another link. The service stores only a digest of the token. The dropdown sets
the permission for a new link. Existing links keep their permissions until
you revoke them with the trash icon.

Signed-in visitors opening a valid share link
get immediate access with that permission without sending a request (even while
**Block new access requests** is enabled), and the link fragment is removed from
the browser address bar. Redeeming a view link never downgrades an existing
editor or owner, and blocked accounts cannot redeem links. Revoking a share link
stops new joins without removing people already listed under **People with access**.
Boards support up to 20 active share links.

Leave Share open to see new requests when you
return to the tab and every 30 seconds while the tab is visible.
Under **Access requests**, the checkmark approves a request for view-only
access. The cross denies it and lets the person request again. The circle
with a slash blocks the account until you use the undo arrow to unblock it.
**Block new access requests** pauses new requests for the board and keeps
current requests and viewers in place.

Under **People with access**, open the dropdown beside a member’s name and
choose **Can edit** (pencil) or **Can view** (eye). Hover over the icon to
check their current permission. The cross revokes access. Blocking a member
also removes their access and prevents new requests.

Viewers can read the board and its embedded images, download a local copy or
duplicate it into their own library. Editors can also change the shared board.
Only the owner can manage access or delete the original. Only the owner's quota counts the original board.

Revoking access closes the member’s live view. The browser checks open shared boards
on focus and every 30 seconds while visible. Once it detects a revocation,
it clears the board and shows the permission screen. Copies people have
already saved remain on their devices.

### Working together

Open the same board in the browser or VS Code. The canvas shows who is
connected, their cursors, selections and outlines of objects being moved.
Text stays on your device until you finish editing. A short renewable lease
shows who is editing text or moving an object. Wait for them to finish
before editing the same field. Other fields can change independently.

Undo and Redo on the canvas apply only to your changes in this session.
An AI batch counts as one change. If another edit overlaps yours, review
the pending work and the online board before reapplying. After a stale AI
edit, reload if necessary and have the tool read the board and Legend again.

If access ends during editing, look under **Boards → Pending shared edits**
in the original browser profile to download your input as JSON. It contains
your changed fields for manual review. Other people’s saved changes stay
on the board. In VS Code, shared input recovery files end in
`.pending.json` in the account's extension storage folder.

Previews load as you scroll. Boards with more than 500 objects and connections
combined, or boards that exceed the image capture limits, still open from
their cards without a preview.

## VS Code

In **Explorer → Bordje Cloud**, choose **Sign In**. Sign in to your account on
bordje.dev if needed, refresh the connection page and create a one-time code.
Paste it into VS Code and confirm the account. Each connection lasts seven days.
Choose **Sign Out** before connecting a different account. Browser and extension
sessions are independent.

Choose **New Cloud Board** or open a board from the view. A folder is optional.
With a single local workspace folder, relative links resolve there and connected
AI tools can access open boards. Sync sends the board, including embedded data
and link paths. It never follows links or transfers linked file contents.
Local boards stay local even after sign-in. **Bordje: Save Copy to Cloud** and
**Bordje: Save Local Copy** make independent copies. Pick a new filename for export.

### Cloud link files (`*.bordje.url`)

To keep a cloud board discoverable in a Git repository without keeping a stale
copy of its JSON, run **Bordje: Convert to Cloud Board** on a local
`*.bordje.json` file (from the Command Palette, Explorer context menu, or editor
title menu). Bordje prompts to sign in if needed, warns about unsaved local edits
or local `bordje.assets/images/` references (which stay local paths and are not
uploaded), uploads the board, creates a sibling `<name>.bordje.url` file, removes
the local `<name>.bordje.json`, and opens the live `bordje-cloud:` tab.

Each `*.bordje.url` file stores one UTF-8 line with the canonical board URL and
no tokens, fragments, credentials or mutable board metadata:

```text
https://bordje.dev/?board=<opaque-board-id>
```

Clicking a `*.bordje.url` file in Explorer shows a cloud-badged Bordje icon
(and a `☁` decoration) and opens the live `bordje-cloud:` board using your
VS Code session while associating relative file links and MCP AI tools with the
link file's workspace folder (including in multi-root workspaces). Signed-out
users see **Sign In to Bordje Cloud** and **Open in Browser**; users without
access see **Open in Browser to Request Access** and **Retry**. Invalid links or
links targeting untrusted origins are rejected without sending credentials.
Inspect the raw URL anytime via **Open With… → Text Editor**.

Use **Bordje: Create Cloud Link in Workspace** (or the inline action in the
**Bordje Cloud** Explorer view) to add a `*.bordje.url` pointer for an existing
cloud board. Use **Bordje: Convert to Local Board** on a `*.bordje.url` file or
linked cloud board to save the current snapshot back to `<name>.bordje.json` and
remove the `.bordje.url` file (the cloud board itself remains until deleted).

VS Code also registers `vscode://NotJustSound.bordje/board/<boardId>`. In the
hosted browser editor, **Boards → Open in VS Code** opens the live board directly
in your authenticated VS Code session.

The status bar shows sync progress. Wait for **Synced** before changing devices.
Canvas edits save to extension storage even with local save-on-edit disabled.
The active board checks for remote changes every 30 seconds and on window focus.
Refresh the Explorer view to see newly created boards. Reopen your own cached boards
offline in the same workspace and profile. Empty windows use global extension
storage. Shared boards are marked **View only** or **Can edit**. They require online access
to open, stay out of the offline cache and close when VS Code detects revocation.
On reconnect, the editor checks pending work against the latest online revision. If confirmation is uncertain, review the work before retrying.
A conflict preserves your edits. Click the sync status to save a separate copy
or explicitly discard your edits and reload the remote version. Sign in again
with the same account to resume expired sessions.

Sign-out closes cloud tabs and retains recovery data. Anyone with access to
your device profile can read cached boards. Use separate profiles on shared
devices. Removing extension storage can erase unsynced work.

### Pairing protocol

Open `GET /v1/pair` on bordje.dev. A signed-in, same-origin form POST issues a
single-use code valid for five minutes. The extension sends the code to the same
endpoint by POST in `X-Bordje-Pair` without a browser Origin. The JSON response
contains `id`, `login` and an independent `token`. Only the extension host stores
the session in SecretStorage. HTTPS requests to the fixed service origin use
the token as the `__Host-bordje` cookie with the account and Origin checks below.
Sign-out calls `POST /v1/logout`. Never log codes, tokens or authentication headers.

## Images

Use **Import image** to add a local PNG, JPEG or WebP. The browser embeds a
static PNG in the board. Each individual embedded PNG must fit in 1 MiB
(including base64 encoding), and the whole board must fit in 10 MiB and your
account's pooled 100 MiB storage allowance. If a save exceeds a limit, the
previous online version is preserved; download a local copy before removing
an image, replacing it with a smaller one or freeing space in another board.
Each duplicate or download includes its own copy. Removing the object removes
its bytes from the next saved snapshot. Other objects, templates and boards
keep their own copies.

Paste an HTTPS image address to save just the URL. The image host controls
availability. Showing a web image in the viewport or exporting it contacts that host. Anyone
with a copy of the board can read the full URL, including query parameters.
Workspace asset paths stay as paths. Import the original image in the browser
to include its pixels.

### Storage limits

Each account receives a pooled **100 MiB** (`104,857,600` UTF-8 bytes) storage
allowance across all owned boards, separate from the **100 owned boards** count
limit.

Byte accounting measures the canonical UTF-8 JSON size of each owned board
document (`JSON.stringify(board)`), including embedded base64 PNGs, nodes,
connectors, layout, embedded Legend, comments and metadata. Server envelope fields
(`boardId`, `revision`, `role`, `modified`) and sharing metadata are excluded.
Shared boards count only against their owner's allowance; edits made by shared
editors consume the owner's allowance. Replacing a board counts only its net
size delta, duplicating adds another full copy, deleting releases its bytes
immediately, and merging accounts checks both the 100-board and 100 MiB limits
atomically.

Remaining technical limits: **10 MiB** (`10,485,760` UTF-8 bytes) per individual
board, **1 MiB** per individual embedded PNG data URL, 256 characters per title,
50 pending access requests per board, and 20 active share links per board.
If a save exceeds the 10 MiB per-board limit or the 100 MiB account allowance,
the service rejects it with `413` while keeping the previously saved version
intact; clients retain pending edits so you can save a local copy, reload the
remote version or retry after freeing space. Only the latest cloud version is
available online. It stays until deleted. Confirming **Delete** removes it from
the service without an undo option. Operational backups may retain data
temporarily. Downloads, browser drafts and pending recovery copies on devices
remain separate.

**Account → Delete account** asks you to confirm the displayed identity.
Download any boards you want to keep first. Deletion removes all its cloud
boards and ends every session. Returning with the same provider starts with
an empty library. Local recovery copies, downloads and browser drafts remain.

## Recovering work

Normal autosaves leave the header unchanged. If edits remain unconfirmed for
five seconds, the header shows **Pending**, **Retry save** and **Save local copy**.
Retry is disabled while a request is in flight. Failures and conflicts appear immediately.

Pending edits are stored in this browser by account, board and editing
session. Reconnect or use **Retry save** after a failure. If signed out,
sign back into the same account. Reopen the URL or choose **Recover** in
**Boards** on the original device. If another save won, **Save as copy**
keeps both versions. **Reload remote** discards your pending edits after
confirmation. Download first if unsure. For a deleted board, save a copy.

To remove one recovery copy, choose **×** beside **Recover** in **Boards** and
confirm. This permanently removes that copy from this browser. The saved
cloud board, browser draft and other recovery copies stay intact.

Browser storage is local to the profile and can be inspected by people with
access to that profile. Use separate profiles on shared devices. Clearing
site data removes drafts and recovery copies. If storage is unavailable or
full, download before closing the tab. Offline HTML always uses downloads.

## Ownership

- The public repository owns the board format, API contract and client
  logic shared by the standalone and VS Code hosts. Each host manages its own
  login session and local storage.
- The private service verifies identity, board access and quotas on every
  operation. It owns persistence, access policy and live sessions.
- Signing in alone never uploads a draft. Signed-in edits default to cloud storage. A workspace link never
  grants permission to read or upload its target.

## Hosted session protocol

The normal build enables accounts only on `https://bordje.dev`.
For a local service, run `npm run build:standalone -- --local-account`.
Serve the separate `builds/local/index.html` at `http://127.0.0.1:8787/`.
This build restricts account requests to that loopback address. Use the same origin for
all requests. Browsers manage the secure HttpOnly cookie. Session responses
must use `Cache-Control: no-store`.

- Open `GET /v1/auth/github`, `/v1/auth/google` or `/v1/auth/microsoft` in a
  compact window or a separate tab. The service redirects to that provider and handles its callback
  at `/v1/auth/callback` (GitHub), `/v1/auth/callback/google` or
  `/v1/auth/callback/microsoft`. Close the window to cancel.
  Only successful authorization sets a session. Return to the
  editor without replacing in-memory edits. On success the callback page
  sends `changed` on the same-origin `bordje-session` BroadcastChannel
  before asking the browser to close the sign-in window.
  Sign-out sends the same signal. Receiving tabs recheck the session API.
- `GET /v1/session` returns 200 with JSON such as
  `{"id":"github:123","login":"octocat"}`. Treat the ID as opaque and stable.
  The `provider` and `identityId` identify the current method.
  `identities` lists linked methods with opaque `id`, `provider` and `login`.
  When these fields are absent or a session refresh fails while signed in,
  clients keep all three provider controls visible in a disabled state with a
  temporary unavailability notice. Optional `displayName` and `avatar` (base64 PNG, JPEG or WebP data URL, up to 32 KiB decoded) personalize the header. The login is for display only. A 401 means guest, invalid, expired or revoked.
  Recheck on startup, focus and history restoration. An unavailable service
  leaves guest editing usable.
- `POST /v1/identities/{provider}` requires the editor Origin and current
  `X-Bordje-Identity`. Open the returned `url` in the sign-in popup. Both
  authorizations must complete in the initiating session. Linking a new identity
  broadcasts the session change. If the selected identity already owns another
  account, the callback renders a merge confirmation preview (or a `409`
  explanation for provider conflicts or combined totals above the 100-board
  limit) without moving any boards.
- `POST /v1/identities/merge` requires the editor Origin, the initiating
  session cookie, and URL-encoded form fields `token` and `action` (`confirm` or
  `cancel`). Cancelling leaves both accounts unchanged. Confirming atomically
  rechecks ownership, provider conflicts, exact board counts, the 100-board
  limit and identity sets before transferring boards and identities, revoking
  absorbed sessions, deleting the absorbed user record and broadcasting the
  session change. Any concurrent change or conflict returns `409` and leaves
  both accounts unchanged.
- `DELETE /v1/identities/{id}` requires the editor Origin and
  `X-Bordje-Account`. A 204 confirms revocation. A 409 means the identity
  changed or it is the last method. Refresh the session after either result.
- `GET /v1/usage` requires the same account header as board reads. It returns
  the owned board count and allowance alongside pooled byte usage, remaining
  space and the per-board technical limit, for example
  `{"boards":12,"limit":100,"bytesUsed":5242880,"bytesLimit":104857600,"bytesRemaining":99614720,"maxBoardBytes":10485760}`.
- `DELETE /v1/account` requires the editor Origin and `X-Bordje-Account`
  matching the live session. A 204 confirms removal of all cloud boards
  and sessions across all linked identities. A stale identity receives 401.
- `POST /v1/logout` requires the editor Origin and no body. A 204 confirms
  revocation and cookie removal. On failure allow a retry.

Account changes clear the cloud view and board list. Each board request
includes `X-Bordje-Account` with the stable user ID from the session
response. A mismatch returns 401. Only the verified
session authorizes access. Mutations require the editor Origin. All responses
use no-store. Missing and inaccessible IDs both return 404.

## v1 snapshot and sharing protocol

| Request                                         | Successful response                                                                                       |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /v1/boards`                                | 200 with an array of boardId, name, revision, modified (Unix ms) and role records                         |
| `DELETE /v1/boards/{boardId}`                   | 204 with no body (owner only)                                                                             |
| `POST /v1/boards`                               | 201 with a new owner snapshot, even for a repeated document ID                                            |
| `GET /v1/boards/{boardId}`                      | 200 with the current snapshot and caller `role` (`owner`, `editor` or `viewer`)                           |
| `PUT /v1/boards/{boardId}`                      | 200 with the newly committed snapshot (owner or editor)                                                   |
| `POST /v1/boards/{boardId}/requests`            | 202 with `{"accepted":true}` uniformly (recorded, missing, pending, capped or blocked)                    |
| `GET /v1/boards/{boardId}/access`               | 200 with `blockRequests`, `members`, `requests` and `links` (owner only)                                  |
| `PATCH /v1/boards/{boardId}/access`             | 200 with updated access state after setting `{"blockRequests":boolean}` (owner only)                      |
| `POST /v1/boards/{boardId}/links`               | 201 with `{link:{id,role,created,token},access}` after setting `{"role":"viewer"\|"editor"}` (owner only) |
| `DELETE /v1/boards/{boardId}/links/{linkId}`    | 200 with updated access state after revoking a share link (owner only)                                    |
| `POST /v1/boards/{boardId}/share`               | 200 with `{boardId,role}` after redeeming `{"token":"..."}` (signed-in visitor)                           |
| `PUT /v1/boards/{boardId}/members/{userId}`     | 200 with updated access state (owner assigns `viewer` or `editor` to a requester or member)               |
| `DELETE /v1/boards/{boardId}/members/{userId}`  | 200 with updated access state after revoking membership (owner only)                                      |
| `PUT /v1/boards/{boardId}/requests/{userId}`    | 200 with updated access state after `{"status":"blocked"}` (owner only)                                   |
| `DELETE /v1/boards/{boardId}/requests/{userId}` | 200 with updated access state after denying or unblocking a request (owner only)                          |

POST and PUT `/v1/boards` take a [board document](../schemas/bordje.schema.json) as JSON.
The [snapshot](../schemas/cloud-snapshot.schema.json) wraps the document with
an opaque storage ID, revision and optional `role`. These values stay out of downloaded
`.bordje.json` files. API and board format versions evolve independently.

`POST /v1/boards/{boardId}/requests` always returns the same `202` response so
it never leaks whether a board exists, whether a prior request is pending,
whether the 50-pending-request cap per board was reached, or whether requests
are blocked for that user or board. `POST /v1/boards/{boardId}/links` stores only
a SHA-256 digest of the generated token, returns the raw token once, and caps
active links at 20 per board (`409` when full). `GET /v1/boards/{boardId}/access`
never exposes raw link tokens. `POST /v1/boards/{boardId}/share` returns `404` for
invalid, revoked or blocked-user redemptions, clears any pending request on
success, and never downgrades an existing `editor` or `owner`. Unapproved and unrelated users still
receive 404 on board and access endpoints. Approved `viewer` members receive
403 on board `PUT` and `DELETE`
and `/access`, `/links`, `/members/*` or `/requests/*`. `GET /v1/usage` counts only
boards owned by the requesting account.

Return the snapshot revision as a quoted strong ETag. Require it in `If-Match` for board updates and deletion.
Atomically reject a stale revision with 412 or a missing precondition with 428. Clients retain unsaved edits for recovery. Never retry by silently
overwriting another session's changes. Duplicate by POSTing a fetched board and rename
via PUT. Invalid documents return 400, oversized bodies 413, unsupported
media types 415 and account quota exhaustion 409. The editor uses
`/?board={boardId}` for private links.

## Live protocol v1

A snapshot with `live: true` enables a same-origin WebSocket at
`/v1/boards/{boardId}/live?account={encodedAccountId}`. The expected account
guards against stale tabs. Authentication uses the session cookie and editor
Origin. Never place session tokens in the URL. Other snapshots use conditional
HTTP saves. Presence and activity are separate from downloadable board data.

- `welcome` contains the connection ID, role, board, revision, room epoch and
  sequence number. `presence` lists authorized peers, locks, cursor, selection
  and geometry previews. Clients throttle `activity` and send no draft text.
- `lease` requests a list of text or geometry fields. `leased` returns the
  corresponding tokens. Renew while drafting and release with an empty list.
- `edit` sends the epoch, unique edit ID, base revision, changes and tokens.
  [Field changes](../src/board/live-fields.ts) carry a key and the expected and
  proposed values. Omission means absence. Geometry shares one lease per
  target. AI submissions require an exact base revision.
- A successful `commit` carries the resulting board, revision, sequence, author,
  connection and edit ID. Only the matching sender clears that pending edit.
  `rejected` explains a failure. Clients request `resync` on sequence gaps,
  discard stale presence on disconnect and review ambiguous saves. A new
  epoch invalidates prior leases and sequence numbers. A new `welcome` can
  change permissions. `revoked` ends access.

## Local development

Maintainers with access can clone the service into `Bordje-Cloud/` at the
repository root. Use separate installs, checks, commits, PRs and deployments.
The folder is ignored, with no submodule or workspace dependency. Review
contract changes publicly and pin a reviewed contract version in the service
when implementing the API. Never rely on a parent checkout at runtime.
