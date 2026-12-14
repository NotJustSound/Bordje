import * as vscode from 'vscode';
import {
  defaultHotkeys,
  parseHotkeys,
  type Hotkeys,
} from '../board/protocol/hotkeys';
import { invariant } from '../board/model';

export function readHotkeys(resource: vscode.Uri): Hotkeys {
  try {
    return parseHotkeys(
      vscode.workspace.getConfiguration('bordje', resource).get('hotkeys', {}),
    );
  } catch {
    return { ...defaultHotkeys };
  }
}

export async function saveHotkeys(
  resource: vscode.Uri,
  hotkeys: Hotkeys,
  expected: Hotkeys,
): Promise<void> {
  hotkeys = parseHotkeys(hotkeys);
  invariant(
    JSON.stringify(readHotkeys(resource)) ===
      JSON.stringify(parseHotkeys(expected)),
    'Hotkeys changed in another editor. Reopen Settings and try again.',
  );
  const configuration = vscode.workspace.getConfiguration('bordje', resource);
  const target =
    configuration.inspect('hotkeys')?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;
  // Store the full mapping so inherited object settings cannot revive cleared defaults.
  await configuration.update('hotkeys', hotkeys, target);
}
