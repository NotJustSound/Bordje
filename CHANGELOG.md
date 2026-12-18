# Changelog

For releases after 1.0.2, see the [release notes](.changelog/) or run
`npm run changelog` to generate the full history in `builds/CHANGELOG.md`.

## 1.0.2

- Settings now follow the VS Code theme, save valid edits automatically and
  include Undo. Find grid width and compact display toggles under UI.
- Preview and rearrange the full drawing toolbar, hide controls and add dividers.
- Find hotkeys by group and record shortcuts or two-step sequences with Listen.
- Double-click the board name in the toolbar to rename the board and its file.

## 1.0.1

- Fixed connectors doubling back between closely spaced objects when AI creates or
  reroutes them. For existing tangled connectors, use **Reset Position**.

## 1.0.0

Initial public release, licensed under Apache License, Version 2.0.

- Brainstorming canvas with shapes, text, sticky notes, images and nested Group frames.
- Reusable Legend types, labelled connectors, file links and explicit layout commands.
- Local JSON documents with native Undo/Redo and support for board schemas 2 and 3.
- Context copying and external AI assistance through revision-checked MCP tools.
- **Bordje: Set Up AI Tools** installs skills and configures supported AI clients.
- Support for VS Code 1.82.0 and newer.
