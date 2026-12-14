import type { Viewport } from '@xyflow/react';
import type { ClientMessage } from '../board/protocol/messages';

interface EditorState {
  viewport?: Viewport;
  selected?: string[];
  snapToGrid?: boolean;
}
interface VSCodeApi {
  postMessage(message: ClientMessage): void;
  getState(): EditorState | undefined;
  setState(state: EditorState): void;
}
declare function acquireVsCodeApi(): VSCodeApi;
export const vscode = acquireVsCodeApi();

export const initial = vscode.getState() ?? {};
