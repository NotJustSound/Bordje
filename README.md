# Bordje

Bordje is an open-source brainstorming and diagramming canvas inside VS Code.
Sketch ideas with shapes, sticky notes, images and groups, then connect them to
show how they relate. Reusable Legend types keep your diagrams consistent.

Boards live in readable `.bordje.json` files alongside your project, with native
Undo/Redo and optional links to workspace files. You can draw by hand or connect
your own AI assistant to help create and edit boards.

This repository contains the VS Code extension, board format and schemas, AI
connection tools, tests and documentation.

![Bordje canvas showing a mind map of its features, with reusable Legend types and labelled branches.](docs/images/canvas-overview.png)

## Quick start

Requires **VS Code 1.82.0 or newer** and a local desktop workspace.

1. **Install Bordje.** Search for **Bordje** in the VS Code Extensions view.
   If you have a `bordje-<version>.vsix` package, open the Command
   Palette (**Ctrl/Cmd+Shift+P**), run **Extensions: Install from VSIX…**, and select
   the package. To build one from this repository, follow the
   [developer guide](docs/development.md).
2. **Create a board.** Open a project folder, run **Bordje: New Board** from the
   Command Palette, and choose where to save it.
3. **Add ideas.** Choose a shape in the toolbar and click the canvas. Type its
   text, then click outside to finish. Double-click an object or press **F2**
   to edit its text again.
4. **Connect ideas.** Select an object and drag an outer circular connection
   handle to another object. Double-click the connection to add a label.

Drag objects to move them, **Space+drag** to pan, and scroll to zoom. **Fit View**
in the lower-left corner brings the diagram into view. Edits save automatically;
use **Ctrl/Cmd+Z** to undo.

### AI tools

To use an assistant, keep Bordje open in a **trusted local desktop workspace**,
with **Node.js 22** available on the same machine.

1. Run **Bordje: Set Up AI Tools** and choose your client: Codex, GitHub Copilot,
   Claude Code, Cursor, Antigravity or Continue.
2. Restart the client's server or session and allow its Bordje tools when prompted.
   Continue needs a manual MCP connection; follow the [AI setup guide](docs/ai-setup.md#continue-or-another-ai-tool).
3. Ask your assistant: **“List my Bordje boards.”** Then try **“Add three connected
   steps: Plan, Build and Review.”**

For client instructions and connection troubleshooting, see the
[AI setup guide](docs/ai-setup.md). Choose your AI model in your client.

## Documentation

| Guide                                            | What you will find                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| [User guide](docs/user-guide.md)                 | Drawing, hotkeys, Legend types, groups, connections, images, sharing and saving |
| [AI setup guide](docs/ai-setup.md)               | Client connections, configuration and troubleshooting                           |
| [Developer guide](docs/development.md)           | Building, packaging, testing and architecture                                   |
| [Contributing](CONTRIBUTING.md)                  | How to propose changes and submit contributions                                 |
| [Board format](docs/board-format.md)             | JSON structure and schema reference                                             |
| [AI editing reference](docs/ai-board-editing.md) | MCP tools and editing boundaries                                                |

Public releases start at **Bordje 1.0.0**. See the
[versioning and board compatibility policy](docs/development.md#release-versioning-and-board-compatibility)
for feature updates and required converters when a new major changes board formats.

See the [changelog](CHANGELOG.md) for changes and the [security policy](SECURITY.md)
to report vulnerabilities privately.

## Licence and support

Copyright 2026 Matthias Peene. Bordje is licensed under the
[Apache License, Version 2.0](LICENSE.txt). Your boards and other created content
remain yours. Third-party components retain their own licences; see
[third-party notices](THIRD_PARTY_NOTICES.md).

Enjoying Bordje? [♥ Support its development on GitHub Sponsors](https://github.com/sponsors/matthiaspeene?frequency=one-time&sponsor=matthiaspeene)
to help fund improvements and bug fixes.

## Standalone browser version

Open [bordje.dev](https://bordje.dev) in a desktop Chromium browser to edit
boards without VS Code. When you return, Bordje reopens your last board in
this browser. A cloud board reopens only if you’re signed in to the same
account and still have access. Otherwise you’ll see your browser draft.
As a guest, **New board** and **Open local board** replace the draft.
Clearing site data can remove it.

In **Account**, choose GitHub, Google or Microsoft (including Outlook.com).
Use **Sign-in methods** to link another provider to the same boards. Authorize
Bordje in the new tab and return to the editor to see your account. Choose **Sign out** to
end the session. Editing works as a guest. Signing in alone leaves the draft local. The first signed-in edit
saves a private cloud copy. The same browser draft remains visible after sign-out and account
changes, so take care on shared devices.

Choose **Boards** in the top bar to open a local file, save a local copy or
start a new board. When signed in, **New board** creates an untitled cloud
board. At your board limit, you can choose a local board instead. Wait for **Saved** before opening its URL on another
device with the same account. See [cloud boards and recovery](docs/cloud.md)
for limits, deletion and what to do if another tab saves first.

In VS Code, choose **Explorer → Bordje Cloud → Sign In** to open these boards
without creating workspace files. Local boards remain independent. See
[VS Code sync and recovery](docs/cloud.md#vs-code) for offline access and conflicts.

To work offline, open **bordje.html** in your browser. Get the file from the
**bordje-standalone** CI artifact or
[build it locally](docs/development.md#standalone-browser-build).

When working offline or if browser storage is unavailable, changes stay in
the tab. Use **Save board** offline, **Save local copy** online or
**Ctrl/Cmd+S** to download a copy at any time.
The original file stays untouched. Workspace files, managed images, custom workspace
shapes and MCP tools require the VS Code extension.
