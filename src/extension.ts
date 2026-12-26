import { registerCloud } from './host/cloud';
import { registerAiSetupCommand } from './host/ai/ai-connection';
import * as vscode from 'vscode';
import { BoardEditor, newBoard, viewType } from './host/editor';
import { registerAiCommands } from './host/ai/ai';
import { refreshMcpLauncher } from './host/ai/mcp-launcher';

export async function activate(
  context: vscode.ExtensionContext,
): Promise<void> {
  await refreshMcpLauncher(
    context.globalStorageUri.fsPath,
    vscode.Uri.joinPath(context.extensionUri, 'dist', 'bordje-mcp.js').fsPath,
  );
  const editor = new BoardEditor(
    context.extensionUri,
    context.globalStorageUri,
  );
  context.subscriptions.push(
    ...registerAiCommands(context),
    ...registerAiSetupCommand(context, editor),
    editor,
    vscode.window.registerCustomEditorProvider(viewType, editor, {
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand('bordje.newBoard', newBoard),
    vscode.commands.registerCommand('bordje.showStatus', () => {
      void vscode.window.showInformationMessage(
        'Bordje is ready. Run Bordje: New Board to start designing.',
      );
    }),
  );
  await registerCloud(context, editor).catch((error: unknown) => {
    void vscode.window.showWarningMessage(
      'Bordje Cloud unavailable: ' + String(error),
    );
  });
}
