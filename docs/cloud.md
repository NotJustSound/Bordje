# Cloud board boundary

This is a draft for [#56](https://github.com/NotJustSound/Bordje/issues/56).
No cloud endpoint is active. The standalone editor, offline HTML and VS Code
extension require no account or private dependencies.

## Ownership

- The public repository owns the board format, API contract and future client
  logic shared by the standalone and VS Code hosts. Each host manages its own
  login session and local storage.
- The private service verifies identity, board access and quotas on every
  operation. It owns persistence, access policy and future live sessions.
- Upload only boards the user chooses to store online. A workspace link never
  grants permission to read or upload its target.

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
