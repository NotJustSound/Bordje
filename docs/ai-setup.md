# AI setup guide

Connect your own AI assistant to Bordje so it can read and edit your boards through
MCP tools. Choose and configure the model in your AI client. Follow the
[installation instructions](user-guide.md#installation) if you have not installed
Bordje yet.

[Connect your client](#connect-your-client) · [Codex](#codex) ·
[GitHub Copilot](#github-copilot) · [Claude Code](#claude-code) ·
[Cursor](#cursor) · [Antigravity](#antigravity) ·
[Continue and other tools](#continue-or-another-ai-tool)

## Connect your client

1. Keep your project open in Bordje in a **trusted local desktop workspace**.
   Your AI client must run on the same machine, with **Node.js 22** available.
2. Open the Command Palette (**Ctrl/Cmd+Shift+P**), run **Bordje: Set Up AI Tools**, and choose
   Codex, GitHub Copilot, Claude Code, Cursor, Antigravity or Continue.
   Setup installs skills and configures MCP for the selected client; Continue
   installs skills and a rule, with guidance for manual MCP configuration.
   If several workspace folders are open, choose the project next. Cancel either
   picker to leave setup unchanged.
3. Restart the client's server or session and allow its Bordje tools when prompted.
   Codex setup registers the server automatically and verifies the saved configuration.
   If that fails, follow the copied configuration instructions; see below.
4. Ask your assistant: **“List my Bordje boards.”** Then try for example:

   > Add a Group called “Login flow” with three connected steps: Enter details,
   > Validate, and Show dashboard. Use the existing Legend types.

![Set Up AI Tools picker showing the supported AI clients.](images/set-up-ai-tools.png)

Setup installs the Bordje skills and configures the connection for
Codex, Copilot, Claude Code, Cursor and Antigravity. It finishes with a short
notification. Setup replaces Bordje-owned skill folders, including custom copies,
while leaving unrelated skills untouched. **Setup help** opens the README’s AI tools section, which links to this guide. You choose
and configure the AI model in your client. Rerun this command and choose the same
client whenever you want to refresh its skills and connection.

**If connection fails:** save any open MCP configuration files, fix invalid JSON,
rerun the command, and restart the server/session. Keep Bordje open and check
that Node.js 22 is on the client's path. Setup preserves unrelated servers,
comments and extra settings; machine-specific configuration should stay local.

## Codex

Run **Bordje: Set Up AI Tools** and choose **Codex**. It refreshes `.agents/skills`, runs
`codex mcp add` and checks the saved server with `codex mcp get --json`.
Setup tries the Codex extension's configured executable, its bundled native CLI,
then `codex` on VS Code's PATH. On success, setup confirms that skills and MCP are configured and asks you to restart Codex;
your clipboard stays unchanged. An existing server entry is updated, so rerunning
setup also replaces old versioned launcher paths.

If registration or verification fails, setup copies an entry beginning
`[mcp_servers.bordje-…]` to your clipboard and shows manual instructions:

1. Open your Codex configuration, normally `~/.codex/config.toml`.
2. Paste the copied entry, preserving your other settings. If that server table
   already exists, replace its entry instead of adding a duplicate.
3. Save and restart the Codex extension or CLI session.
4. Ask Codex to list your Bordje boards.

If you use the Codex CLI, choose **Copy CLI command** in the fallback notification
and run that command in a POSIX terminal instead of pasting TOML. If `codex` is
not found, use the TOML method; installing the CLI is optional.

Choose **Show details** in the failure notification, or open **Output → Bordje
AI setup**, for the attempted executable, failed registration/verification step,
exit/error code and bounded CLI error. Missing executables trigger automatic
discovery fallback. Other errors need the indicated fix: correct invalid TOML,
restore configuration-file permissions, update an incompatible CLI, or rerun after
a timeout. A disabled or different verified entry can indicate project overrides
in `.codex/config.toml` or managed requirements. Setup verifies the saved entry;
it does not test the client's later MCP connection. Diagnostic output omits server
JSON and masks common credential fields.

After moving machines/profiles or migrating an older versioned server path, rerun
setup to refresh the entry. The generated launcher path stays stable across
normal Bordje upgrades. Invoke `$bordje-edit-board` for board changes or
`$bordje-create-types` for Legend changes if the skills are not selected automatically.

## GitHub Copilot

Run **Bordje: Set Up AI Tools** and choose **GitHub Copilot**. It refreshes `.github/skills` and
creates or updates the Bordje entry under `servers` in `.vscode/mcp.json`.

Use local **Agent mode** in VS Code. If tools are missing, run **MCP: List Servers**,
select the `bordje-…` server, and start or restart it. Allow the server when
prompted and enable its tools in the chat tool picker. Restart the chat session
if the skills do not appear, then ask it to list your Bordje boards.

## Claude Code

Run **Bordje: Set Up AI Tools** and choose **Claude Code**. It refreshes `.claude/skills`
and creates or updates the Bordje entry under `mcpServers` in `.mcp.json`.

Start or restart a local Claude Code CLI or VS Code session in this workspace.
Approve the project MCP server when prompted. Use `/mcp` to inspect its connection,
then ask Claude to list your Bordje boards. Check that the session uses the
same project folder if the server is missing.

## Cursor

Run **Bordje: Set Up AI Tools** and choose **Cursor**. It refreshes `.cursor/skills` and
creates or updates the Bordje entry under `mcpServers` in `.cursor/mcp.json`.
The CLI and editor share this configuration; Bordje can stay open in VS Code.

For the CLI, run these commands from your project folder. Replace `<server-name>`
with the `bordje-…` key in `.cursor/mcp.json`:

```sh
agent mcp list
agent mcp enable <server-name>
agent mcp list-tools <server-name>
agent
```

Restart an existing session after setup. If discovery fails, confirm you are in
the configured workspace and Node.js 22 is available, then rerun setup.

## Antigravity

Run **Bordje: Set Up AI Tools** and choose **Antigravity**. It refreshes `.agents/skills`
(shared with Codex) and creates or updates the Bordje entry under `mcpServers`
in `.agents/mcp_config.json`.

Refresh the MCP manager: in the App use **Settings → Customizations → Installed
MCP Servers**; in the IDE use the agent panel's **MCP Servers → Manage MCP Servers**;
in the CLI use `/mcp`. Enable the `bordje-…` server and its tools when prompted.
Ask Antigravity to list your Bordje boards. Restart the session if skills are
missing; CLI sessions can also use `/skills reload`.

Setup leaves global configuration untouched. If an older client does not discover
workspace MCP servers, update it or merge the workspace entry into the global
configuration shown by its MCP manager, preserving other servers. Keep Bordje
running locally in VS Code; cloud sessions cannot reach this bridge.

## Continue or another AI tool

Run **Bordje: Set Up AI Tools** and choose **Continue**. Setup refreshes `.continue/skills` and
`.continue/rules/bordje.md`. Configure your model and MCP connection separately
using the [Continue connection guidance](../skills/bordje-connect/references/setup.md#continue), then
ask in plain language in Continue Agent mode. Restart if its Bordje rule does
not appear. Choose a model with reliable tool support.

Without a connection, **Copy context** lets you discuss the board in any AI chat.
**Bordje: Copy Create Types Prompt** copies instructions, a schema and the
current catalog. Fill in its Request and Palette placeholders, ask your AI for
catalog JSON, and use Legend **Paste** to import the result.

See [AI board edits in the user guide](user-guide.md#ai-board-edits) for everyday
use, or the [AI editing reference](ai-board-editing.md) for tool contracts and
editing boundaries.
