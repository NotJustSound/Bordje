# Cloud board boundary

This is a draft for [#56](https://github.com/NotJustSound/Bordje/issues/56).
Board storage is still pending. The standalone editor, offline HTML and VS Code
extension require no account or private dependencies.

## Ownership

- The public repository owns the board format, API contract and future client
  logic shared by the standalone and VS Code hosts. Each host manages its own
  login session and local storage.
- The private service verifies identity, board access and quotas on every
  operation. It owns persistence, access policy and future live sessions.
- Upload only boards the user chooses to store online. A workspace link never
  grants permission to read or upload its target.

## Hosted session protocol

The normal build enables accounts only on `https://bordje.dev`.
For a local service, run `npm run build:standalone -- --local-account`.
Serve the separate `builds/local/index.html` at `http://127.0.0.1:8787/`.
This build restricts account requests to that loopback address. Use the same origin for
all requests. Browsers manage the secure HttpOnly cookie. Session responses
must use `Cache-Control: no-store`.

- Open `GET /v1/auth/github` in a new tab. The service redirects to GitHub,
  handles `GET /v1/auth/callback` and sets a session on success. Return to the
  editor without replacing in-memory edits. On success the callback page
  sends `changed` on the same-origin `bordje-session` BroadcastChannel.
  Sign-out sends the same signal. Receiving tabs recheck the session API.
- `GET /v1/session` returns 200 with JSON such as
  `{"id":"github:123","login":"octocat"}`. Treat the ID as opaque and stable.
  The login is for display. A 401 means guest, invalid, expired or revoked.
  Recheck on startup, focus and history restoration. An unavailable service
  leaves guest editing usable.
- `POST /v1/logout` requires the editor Origin and no body. A 204 confirms
  revocation and cookie removal. On failure allow a retry.

Account changes never upload, clear or replace the browser draft. There is
no cloud board or preview cache yet. Future clients must discard account data
when identity changes or expires and preserve unsaved edits for recovery.

## Draft v1 snapshot protocol

| Request                    | Successful response                                      |
| -------------------------- | -------------------------------------------------------- |
| `POST /v1/boards`          | 201 with a new snapshot, even for a repeated document ID |
| `GET /v1/boards/{boardId}` | 200 with the current snapshot                            |
| `PUT /v1/boards/{boardId}` | 200 with the newly committed snapshot                    |

POST and PUT take a [board document](../schemas/bordje.schema.json) as JSON.
The [snapshot](../schemas/cloud-snapshot.schema.json) wraps the document with
an opaque storage ID and revision. These values stay out of downloaded
`.bordje.json` files. API and board format versions evolve independently.

Return the revision as a quoted strong ETag. Require it in `If-Match` on PUT.
Atomically reject a stale revision with 412 or a missing precondition with 428. Clients retain unsaved edits for recovery. Never retry by silently
overwriting another session's changes.

## Local development

Maintainers with access can clone the service into `Bordje-Cloud/` at the
repository root. Use separate installs, checks, commits, PRs and deployments.
The folder is ignored, with no submodule or workspace dependency. Review
contract changes publicly and pin a reviewed contract version in the service
when implementing the API. Never rely on a parent checkout at runtime.
