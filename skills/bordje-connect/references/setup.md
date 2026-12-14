# Connect an AI client

In a trusted local desktop VS Code workspace, run **Bordje: Set Up AI Tools**
and choose your client in the picker. If several workspace folders are open,
choose the project to configure next. Cancelling either picker makes no setup
changes.

| Picker selection   | Skills directory   | MCP setup                                                           |
| ------------------ | ------------------ | ------------------------------------------------------------------- |
| **Codex**          | `.agents/skills`   | Automatic CLI registration; copied TOML/CLI fallback                |
| **GitHub Copilot** | `.github/skills`   | `.vscode/mcp.json`, top-level `servers`                             |
| **Claude Code**    | `.claude/skills`   | `.mcp.json`, top-level `mcpServers`                                 |
| **Cursor**         | `.cursor/skills`   | `.cursor/mcp.json`, top-level `mcpServers`                          |
| **Antigravity**    | `.agents/skills`   | `.agents/mcp_config.json`, top-level `mcpServers`                   |
| **Continue**       | `.continue/skills` | Manual connection; setup also refreshes `.continue/rules/bordje.md` |

Setup replaces the selected client's Bordje-owned skill folders and bundled
references, including customised copies; unrelated skills remain untouched.
Continue's Bordje rule is also replaced. Rerun the same command and select the
same client to refresh skills and, for clients with automatic MCP setup, the
connection.

For clients with automatic MCP setup, the command starts the shared bridge and
shows a short notification without opening an editor.
Choose **Setup help** to open the README's AI tools section, then follow its
AI setup guide link for client instructions and troubleshooting.
For Claude, Cursor, Copilot and Antigravity, setup creates the workspace JSON configuration if
missing, or semantically merges the named Bordje entry. It preserves unrelated
servers, comments and extra settings, skips matching values and refreshes outdated
paths. Invalid JSON, duplicate properties, non-object server entries and unsaved
configuration changes stop setup without overwriting the configuration. Existing
files are edited through VS Code and saved; new files use exclusive creation.
Codex setup runs `codex mcp add` and verifies the enabled server's name, stdio
command and exact arguments with `codex mcp get --json`. It tries the Codex extension's
configured executable, bundled native CLI, then `codex` on VS Code's PATH. Unavailable
executables fall through automatically; other CLI errors stop configuration attempts.
An existing server entry is updated, including old launcher paths.
On success, setup confirms that skills and MCP are configured, asks you to
restart Codex and leaves the clipboard unchanged. If registration or verification fails, setup copies the required TOML
entry to the clipboard. Paste it into the Codex configuration, replacing the same
server table if it exists. Alternatively, choose **Copy CLI command** in the
fallback notification and run it in a POSIX terminal.
Choose **Show details** or **Output → Bordje AI setup** for attempted executables,
the failed step, exit/error code and bounded CLI stderr. Diagnostic output omits
server JSON and masks common credential fields. Correct invalid TOML or file permissions,
update an incompatible CLI, or retry a timeout as indicated. Disabled/different
verified entries can reflect `.codex/config.toml` overrides or managed requirements.
Registration verification does not prove that the client has connected.
Generated paths are machine-specific;
keep them local. All five clients use a stable `mcp/bordje-mcp.cjs` launcher in
Bordje's VS Code global storage. Activation and connection setup atomically refresh
the launcher to load the current extension's bundled MCP server. Upgrades no longer
change client commands. Keep Bordje open and restart an existing MCP process
after an upgrade to load the new server.
For existing connections pointing into a versioned extension directory, rerun setup
once: workspace JSON entries and Codex CLI registrations migrate automatically;
use the copied Codex entry if automatic setup fails. Older optional Claude CLI registrations require a manual update or
removal in favour of the workspace configuration. Moving
machines or VS Code profiles still requires setup again.
Node.js 22 must be on the client's PATH. Keep this workspace open in Bordje.
Remote/cloud clients cannot reach this local bridge.

For Copilot, use local Agent mode, run **MCP: List Servers**, start the generated
server and enable its tools in chat. For Claude Code, start a session in this
workspace, approve the project server if prompted and check `/mcp`.
Restart sessions if tools or skills have not refreshed. Ask the client to list your
Bordje boards before requesting edits. The optional `view_board` image requires
a client/model that can consume images; structured editing does not require it.

For Cursor CLI, setup configures `.cursor/mcp.json`; then run `agent`
from that workspace. Use `agent mcp list`, `agent mcp enable <server-name>` and
`agent mcp list-tools <server-name>` to verify discovery before asking for edits.
Use the `bordje-…` server key from `.cursor/mcp.json`. Cursor CLI shares its
configuration with the Cursor editor; Bordje can remain open in VS Code on the
same machine. Skills install in `.cursor/skills`. Restart existing agent sessions
after setup. See [Cursor CLI MCP documentation](https://cursor.com/docs/cli/mcp).

For Antigravity, setup configures `.agents/mcp_config.json` and refreshes
`.agents/skills`, shared with Codex. Open the same workspace locally in Antigravity,
refresh Settings > Customizations > Installed MCP Servers in the App, or use the
agent side panel's MCP Servers manager in the IDE. CLI sessions use `/mcp` to reload
and inspect tools. Ask it to list your Bordje boards. Keep Bordje open in
VS Code on the same machine; cloud sessions cannot use the local bridge.
Older clients that do not discover workspace servers need an update or a manual
merge into the global configuration shown by their MCP manager; setup leaves global
settings untouched. See [Antigravity MCP documentation](https://antigravity.google/docs/mcp).

## Continue

Choose **Continue** in **Bordje: Set Up AI Tools** to refresh its skills and
Bordje rule. This selection does not generate or update an MCP configuration;
configure the local stdio connection separately in Continue. A working connection
must use Bordje's machine-local launcher, registry and workspace arguments, as
recorded in an existing Bordje MCP registration for that workspace. Keep those
paths local and preserve unrelated servers.

Use a model with tool support in Continue Agent mode. Restart the session if its
Bordje rule or skills have not loaded, then ask it to list your Bordje boards.
Without an MCP connection, use **Copy context** to discuss the board or
**Bordje: Copy Create Types Prompt** for Legend catalog JSON to import manually.

See the [VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)
and [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp).
Client setup and the shared transport are covered by extension-host tests; live
Copilot/Claude/Cursor/Antigravity model sessions still require manual verification.

## Direct editing through Codex

In a trusted local workspace, open the board, run **Bordje: Set Up AI Tools** and
choose **Codex**. Setup registers and verifies the server automatically. If that fails,
add the copied workspace-specific TOML to Codex's configuration, preserving existing
settings, or choose **Copy CLI command** in the fallback notification.
Node.js 22 must be available. Restart Codex after changing the connection or
upgrading Bordje so the session refreshes its tools. Rerun **Bordje: Set Up AI Tools**
and choose **Codex** to refresh its skills and connection.

Request board edits directly in the connected client chat.
