import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { aiTargets } from '../host/ai/ai';

/** Select a client while exercising the registered command in the extension host. */
export async function setupAiTools(client?: string): Promise<void> {
  const original = vscode.window.showQuickPick;
  let choices: readonly vscode.QuickPickItem[] | undefined;
  let title: string | undefined;
  vscode.window.showQuickPick = (async (
    items:
      | readonly vscode.QuickPickItem[]
      | Thenable<readonly vscode.QuickPickItem[]>,
    options?: vscode.QuickPickOptions,
  ) => {
    choices = await items;
    title = options?.title;
    return choices.find((item) => item.label === client);
  }) as unknown as typeof vscode.window.showQuickPick;
  try {
    await vscode.commands.executeCommand('bordje.setupAiTools');
    assert.ok(choices, 'Setup must show the client picker');
    assert.deepEqual(
      choices.map((item) => item.label),
      aiTargets.map((target) => target.label),
    );
    assert.equal(title, 'Set Up AI Tools');
    if (client) {
      const selected = choices.find((item) => item.label === client);
      assert.ok(selected, `Missing client: ${client}`);
      assert.match(
        selected.description!,
        client === 'Continue' ? /manual MCP/ : /Skills and MCP/,
      );
    }
  } finally {
    vscode.window.showQuickPick = original;
  }
}
