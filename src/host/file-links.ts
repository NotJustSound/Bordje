import * as vscode from 'vscode';
import type { CanvasObject } from '../board/model';

export async function openLinkedFile(
  uri: vscode.Uri,
  target: CanvasObject['fileTarget'],
): Promise<void> {
  const viewColumn = vscode.ViewColumn.Beside;
  if (!target) {
    await vscode.window.showTextDocument(uri, { viewColumn });
    return;
  }
  const document = await vscode.workspace.openTextDocument(uri);
  const line = Math.min(target.line ?? 1, document.lineCount) - 1;
  const match = target.text
    ? findNearest(document, line, target.text)
    : undefined;
  await vscode.window.showTextDocument(document, {
    viewColumn,
    selection: match ?? new vscode.Range(line, 0, line, 0),
  });
  if (target.text && !match)
    void vscode.window.showWarningMessage(
      `Bordje couldn't find the linked text. Opened line ${line + 1} instead.`,
    );
}

// Look outward from the saved line, preferring the earlier line on ties.
function findNearest(
  document: vscode.TextDocument,
  line: number,
  text: string,
): vscode.Range | undefined {
  function matchAt(index: number) {
    const column = document.lineAt(index).text.indexOf(text);
    if (column >= 0)
      return new vscode.Range(index, column, index, column + text.length);
    return undefined;
  }
  for (
    let distance = 0;
    line - distance >= 0 || line + distance < document.lineCount;
    distance++
  ) {
    if (line >= distance) {
      const match = matchAt(line - distance);
      if (match) return match;
    }
    if (distance && line + distance < document.lineCount) {
      const match = matchAt(line + distance);
      if (match) return match;
    }
  }
  return undefined;
}
