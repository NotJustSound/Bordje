---
name: bordje-connect
description: Help connect an external AI client to Bordje, refresh tool discovery, or troubleshoot unavailable Bordje tools. Use for setup and connection failures.
---

# Connect to Bordje

Use [connection setup](references/setup.md) for the user's client. Ask the user to
run **Bordje: Set Up AI Tools** in their trusted local desktop VS Code workspace
and choose their client in the picker. If several workspace folders are open,
choose the project to configure. The command refreshes skills and configures MCP
for Codex, GitHub Copilot, Claude Code, Cursor and Antigravity. Continue refreshes
skills and its rule only; explain that its MCP connection requires manual setup.
Cancelling either picker leaves setup unchanged.

Codex setup runs its CLI and verifies the saved server; success confirms setup
and asks for a restart. It discovers the Codex extension's configured/bundled native
CLI before trying PATH. If the CLI is unavailable or registration cannot be verified,
setup copies the machine-specific TOML and offers a copied CLI command with manual
instructions. Show details opens Bordje AI setup output with the failed step,
exit/error code and CLI diagnostic. An existing registration is updated; use the
specific error to distinguish discovery, permissions, invalid configuration,
incompatible CLI, timeout and verification problems. Copilot, Claude Code, Cursor
and Antigravity receive workspace MCP configuration automatically.
Setup help opens the README's AI tools section, which links to the AI setup guide.
Preserve unrelated client settings and keep generated paths local.

Bordje must remain open on the same machine. Remote/cloud sessions cannot
reach its local bridge. After setup or an extension upgrade, restart the existing
MCP process/session as the client requires. Verify discovery with `list_boards`.

When tools are unavailable, explain the relevant setup or discovery step. Never
substitute direct board JSON writes. Once connected, use bordje-edit-board for
canvas edits or bordje-create-types for Legend changes. Connection setup alone
does not authorize board edits or source changes.
