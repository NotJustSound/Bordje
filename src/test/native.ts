import * as vscode from 'vscode';

/** Native undo/redo commands can resolve before the document event reaches the host. */
export async function nativeEdit(
  document: vscode.TextDocument,
  command: 'undo' | 'redo',
): Promise<void> {
  // Route undo/redo to the active editor rather than a previously focused panel.
  await vscode.commands.executeCommand(
    'workbench.action.focusActiveEditorGroup',
  );
  let subscription: vscode.Disposable | undefined;
  const changed = new Promise<void>((resolve) => {
    subscription = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === document && event.contentChanges.length) resolve();
    });
  });
  try {
    await vscode.commands.executeCommand(command);
    await changed;
  } finally {
    subscription?.dispose();
  }
}
