import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import {
  applyEdits,
  modify,
  parseTree,
  getNodeValue,
  type Node,
  type ParseError,
} from 'jsonc-parser';
import { invariant } from '../../board/model';
import * as vscode from 'vscode';
import { aiTargets, installAiSkills } from './ai';
import type { BoardEditor } from '../editor';
import { hasFileErrorCode, WorkspaceFiles } from '../files';
import { refreshMcpLauncher } from './mcp-launcher';
import {
  CodexSetupError,
  createCodexRunner,
  type CodexRunner,
} from './codex-cli';

type Client =
  'Codex' | 'GitHub Copilot' | 'Claude Code' | 'Cursor' | 'Antigravity';

const quote = (value: string): string =>
  "'" + value.replaceAll("'", "'\\''") + "'";

export function connectionConfig(
  client: Client,
  root: string,
  registry: string,
  server: string,
) {
  return {
    filename:
      client === 'GitHub Copilot'
        ? '.vscode/mcp.json'
        : client === 'Cursor'
          ? '.cursor/mcp.json'
          : client === 'Antigravity'
            ? '.agents/mcp_config.json'
            : '.mcp.json',
    key: client === 'GitHub Copilot' ? 'servers' : 'mcpServers',
    name:
      'bordje-' + createHash('sha256').update(root).digest('hex').slice(0, 12),
    stdio: {
      ...(client === 'Antigravity' ? {} : { type: 'stdio' }),
      command: 'node',
      args: [server, '--registry', registry, '--workspace', root],
    },
  };
}

/** Edit only Bordje's named properties; preserve comments and unrelated settings. */
export function mergeMcpConfiguration(
  text: string,
  key: string,
  name: string,
  stdio: Record<string, unknown>,
): string {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: true });
  invariant(
    tree?.type === 'object' && errors.length === 0,
    'MCP configuration must contain a valid JSON object. Fix it and rerun setup.',
  );
  const validateKeys = (node: Node): void => {
    if (node.type === 'object') {
      const keys = node.children!.map(
        (property) => property.children![0].value as string,
      );
      invariant(
        new Set(keys).size === keys.length,
        'MCP configuration contains duplicate properties. Fix them and rerun setup.',
      );
    }
    node.children?.forEach(validateKeys);
  };
  validateKeys(tree);
  const config = getNodeValue(tree) as Record<string, unknown>;
  const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const servers = config[key];
  invariant(
    servers === undefined || object(servers),
    `MCP configuration ${key} must be an object.`,
  );
  const existing = servers?.[name];
  invariant(
    existing === undefined || object(existing),
    `MCP server ${name} must be an object.`,
  );
  const formattingOptions = {
    insertSpaces: !/^\t/m.test(text),
    tabSize: text.match(/^ +(?! )/m)?.[0].length ?? 2,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };
  let result = text;
  if (existing === undefined) {
    result = applyEdits(
      result,
      modify(result, [key, name], stdio, { formattingOptions }),
    );
  } else {
    for (const [property, value] of Object.entries(stdio)) {
      if (!isDeepStrictEqual(existing[property], value)) {
        result = applyEdits(
          result,
          modify(result, [key, name, property], value, { formattingOptions }),
        );
      }
    }
  }
  return result;
}

export async function installMcpConfiguration(
  client: Client,
  files: WorkspaceFiles,
  registry: string,
  server: string,
): Promise<void> {
  if (client === 'Codex') return;
  const { filename, key, name, stdio } = connectionConfig(
    client,
    files.root,
    registry,
    server,
  );
  const target = await files.resolve(filename);
  const uri = vscode.Uri.file(target);
  const open = vscode.workspace.textDocuments.find(
    (document) => document.uri.toString() === uri.toString(),
  );
  invariant(
    !open?.isDirty,
    `Save or revert ${filename} before running connection setup.`,
  );
  try {
    await files.requireFile(filename);
  } catch (error) {
    if (!hasFileErrorCode(error, 'ENOENT')) throw error;
    await files.create(
      filename,
      JSON.stringify({ [key]: { [name]: stdio } }, null, 2) + '\n',
    );
    return;
  }
  const document = await vscode.workspace.openTextDocument(uri);
  invariant(
    !document.isDirty,
    `Save or revert ${filename} before running connection setup.`,
  );
  const before = document.getText();
  const version = document.version;
  const after = mergeMcpConfiguration(before, key, name, stdio);
  if (after === before) return;
  invariant(
    (await readFile(await files.requireFile(filename), 'utf8')) === before &&
      document.version === version &&
      !document.isDirty,
    `${filename} changed during setup. Rerun the command.`,
  );
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    uri,
    new vscode.Range(
      document.positionAt(0),
      document.positionAt(before.length),
    ),
    after,
  );
  invariant(
    (await vscode.workspace.applyEdit(edit)) && (await document.save()),
    `Could not save ${filename}.`,
  );
}

/** Machine-specific values for the manual Codex configuration fallback. */
export function codexConfiguration(
  root: string,
  registry: string,
  server: string,
  executable = 'codex',
) {
  const { name, stdio } = connectionConfig('Codex', root, registry, server);
  return {
    toml: `[mcp_servers.${name}]\ncommand = "node"\nargs = ${JSON.stringify(stdio.args)}\n`,
    cli: `${executable === 'codex' ? executable : quote(executable)} mcp add ${name} -- node ${stdio.args.map(quote).join(' ')}`,
  };
}

/** Let Codex write its own configuration, then verify the persisted server entry. */
export async function installCodexConfiguration(
  root: string,
  registry: string,
  server: string,
  run: CodexRunner = createCodexRunner(root),
): Promise<void> {
  const { name, stdio } = connectionConfig('Codex', root, registry, server);
  await run(['mcp', 'add', name, '--', stdio.command, ...stdio.args]);
  const output = await run(['mcp', 'get', name, '--json']);
  let saved: {
    name?: unknown;
    enabled?: unknown;
    transport?: { type?: unknown; command?: unknown; args?: unknown } | null;
  } | null;
  try {
    saved = JSON.parse(output) as typeof saved;
  } catch {
    throw new CodexSetupError(
      'Codex returned invalid verification data. Update Codex or use the copied TOML.',
      'Verification: codex mcp get returned invalid JSON. Its output was omitted because server configuration may contain credentials.',
      run.executable,
    );
  }
  const differences = [
    saved?.name === name ? '' : 'server name',
    saved?.enabled === true ? '' : 'enabled state',
    saved?.transport?.type === 'stdio' ? '' : 'transport type',
    saved?.transport?.command === stdio.command ? '' : 'command',
    isDeepStrictEqual(saved?.transport?.args, stdio.args)
      ? ''
      : 'launcher/registry/workspace arguments',
  ].filter(Boolean);
  if (differences.length) {
    throw new CodexSetupError(
      'Codex saved a disabled or different server entry. Check project configuration overrides or use the copied TOML.',
      `Verification: expected enabled stdio server ${name}, command node, and the generated launcher/registry/workspace arguments. Mismatched fields: ${differences.join(', ')}. Check .codex/config.toml overrides and Codex managed requirements.`,
      run.executable,
    );
  }
}

export function registerAiSetupCommand(
  context: vscode.ExtensionContext,
  editor: BoardEditor,
): vscode.Disposable[] {
  let output: vscode.OutputChannel | undefined;
  const setupDetails = (
    failure: CodexSetupError,
    cli: string,
  ): vscode.OutputChannel => {
    if (!output) {
      output = vscode.window.createOutputChannel('Bordje AI setup');
      context.subscriptions.push(output);
    }
    output.clear();
    output.appendLine(
      `${failure.message}\n\n${failure.details}\n\nManual registration command:\n${cli}\n\nFix the reported issue and rerun Set Up AI Tools and choose Codex, or paste the copied TOML into your active Codex config.toml, replacing this server table if it exists. Then restart Codex.`,
    );
    return output;
  };
  return [
    vscode.commands.registerCommand('bordje.setupAiTools', async () => {
      try {
        invariant(
          vscode.workspace.isTrusted && !vscode.env.remoteName,
          'AI setup requires a trusted local desktop workspace.',
        );
        const folders = (vscode.workspace.workspaceFolders ?? []).filter(
          (folder) => folder.uri.scheme === 'file',
        );
        invariant(folders.length > 0, 'Open a local workspace first.');
        const target = await vscode.window.showQuickPick(
          aiTargets.map((target) => ({
            ...target,
            description:
              target.label === 'Continue'
                ? 'Skills; manual MCP connection'
                : 'Skills and MCP connection',
          })),
          { placeHolder: 'Choose your AI tool', title: 'Set Up AI Tools' },
        );
        if (!target) return;
        const folder =
          folders.length === 1
            ? folders[0]
            : await vscode.window.showWorkspaceFolderPick({
                placeHolder: 'Choose the project for Bordje AI tools',
              });
        if (!folder) return;
        invariant(
          folder.uri.scheme === 'file',
          'Choose a local workspace folder.',
        );
        const root = await realpath(folder.uri.fsPath);
        const files = new WorkspaceFiles(root);
        const help = 'Setup help';
        const openHelp = () =>
          vscode.commands.executeCommand(
            'markdown.showPreview',
            vscode.Uri.joinPath(context.extensionUri, 'README.md').with({
              fragment: 'ai-tools',
            }),
          );
        if (target.label === 'Continue') {
          await installAiSkills(context.extensionUri, files, target);
          void vscode.window
            .showInformationMessage(
              'Bordje: Continue skills and rule refreshed. Configure its MCP connection manually using Setup help, then restart your AI session.',
              help,
            )
            .then(async (action) => {
              if (action === help) await openHelp();
            });
          return;
        }
        const client = target.label;
        await editor.ensureBridge();
        const launcher = await refreshMcpLauncher(
          context.globalStorageUri.fsPath,
          vscode.Uri.joinPath(context.extensionUri, 'dist', 'bordje-mcp.js')
            .fsPath,
        );
        await installAiSkills(context.extensionUri, files, target);
        await installMcpConfiguration(
          client,
          files,
          editor.bridge.directory,
          launcher,
        );
        if (client === 'Codex') {
          try {
            await installCodexConfiguration(
              root,
              editor.bridge.directory,
              launcher,
            );
          } catch (error) {
            const failure =
              error instanceof CodexSetupError
                ? error
                : new CodexSetupError(
                    'Codex setup failed. Use the copied TOML or choose Show details.',
                    'Registration or verification failed without a recognized CLI diagnostic.',
                  );
            const config = codexConfiguration(
              root,
              editor.bridge.directory,
              launcher,
              failure.executable,
            );
            const details = setupDetails(failure, config.cli);
            await vscode.env.clipboard.writeText(config.toml);
            void vscode.window
              .showWarningMessage(
                `Bordje: ${failure.message} MCP configuration copied; paste it into your Codex config.toml and restart Codex, or choose Copy CLI command and run it in a terminal.`,
                'Show details',
                'Copy CLI command',
                help,
              )
              .then(async (action) => {
                if (action === 'Show details') details.show(true);
                else if (action === 'Copy CLI command')
                  await vscode.env.clipboard.writeText(config.cli);
                else if (action === help) await openHelp();
              });
            return;
          }
          void vscode.window.showInformationMessage(
            'Bordje: Codex skills and MCP connection configured. Restart Codex to use them.',
          );
        } else {
          void vscode.window
            .showInformationMessage(
              `Bordje: ${client} skills and MCP connection configured. Restart its server or session, then ask it to list your Bordje boards.`,
              help,
            )
            .then(async (action) => {
              if (action === help) await openHelp();
            });
        }
      } catch (error) {
        void vscode.window.showErrorMessage(
          `Bordje: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
  ];
}
