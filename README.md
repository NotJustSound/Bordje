# Bordje

Bordje is an open-source brainstorming and diagramming canvas for VS Code
and desktop browsers.
Sketch ideas with shapes, sticky notes, images and groups, then connect them to
show how they relate. Reusable Legend types keep your diagrams consistent.

Boards live in readable `.bordje.json` files. In VS Code, you can link objects to
workspace files, use native Undo/Redo or connect your own AI assistant.

This repository contains the VS Code extension, offline browser app, board
format and schemas, AI connection tools, tests and documentation.

![Bordje canvas showing a mind map of its features, with reusable Legend types and labelled branches.](docs/images/canvas-overview.png)

## Use Bordje without VS Code

Open **bordje.html** in a desktop Chromium browser. Once you have the file you
can work offline. Get it from the **bordje-standalone** artifact of a CI run
that includes the standalone build, or [build it locally](docs/development.md#standalone-browser-build).

Choose **Open board** to load a `.bordje.json` file, or start drawing on the
blank canvas. Choose **Download board** or press **Ctrl/Cmd+S** to keep a copy.
Edits stay in this tab until you download them. Check your downloads before
closing the tab.

Board-local Legend types, groups, connectors, layout and Undo/Redo work offline.
The browser preserves file links and image references without accessing their
targets. Use the VS Code extension for managed images, custom workspace shapes,
workspace files and AI tools.

## Quick start in VS Code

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
