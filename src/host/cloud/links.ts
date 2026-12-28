import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ApiError } from '../../board/cloud';
import {
  cloudLinkExtension,
  defaultCloudOrigin,
  formatCloudLink,
  isCloudLinkFilename,
  parseCloudLink,
} from '../../board/cloud-link';
import { isImageAssetPath } from '../../board/images/assets';
import { allObjects, invariant, type Board } from '../../board/model';
import { workspaceFiles } from '../editor';

export const cloudLinkViewType = 'bordje.cloudLinkEditor';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function hasLocalImageAssets(board: Board): boolean {
  const scopes = [
    board.nodes,
    ...(board.templates ?? []).map((template) => [template.root]),
  ];
  return scopes.some((nodes) =>
    allObjects({ nodes }).some(
      (node) => node.image !== undefined && isImageAssetPath(node.image),
    ),
  );
}

export function siblingBoardUri(
  uri: vscode.Uri,
  extension: '.bordje.json' | typeof cloudLinkExtension,
): vscode.Uri {
  const current = uri.fsPath;
  const stem = isCloudLinkFilename(current)
    ? current.slice(0, -cloudLinkExtension.length)
    : current.toLowerCase().endsWith('.bordje.json')
      ? current.slice(0, -'.bordje.json'.length)
      : '';
  invariant(stem, 'Expected a .bordje.json or .bordje.url file.');
  return vscode.Uri.file(`${stem}${extension}`);
}

export async function writeCloudLinkExclusive(
  uri: vscode.Uri,
  boardId: string,
  allowedOrigin = defaultCloudOrigin,
): Promise<void> {
  invariant(
    uri.scheme === 'file' && isCloudLinkFilename(path.basename(uri.fsPath)),
    'Cloud link filenames must end in .bordje.url.',
  );
  const files = workspaceFiles(uri);
  await files.create(
    files.relative(uri.fsPath),
    formatCloudLink(boardId, allowedOrigin),
  );
}

export class CloudLinkDecorationProvider
  implements vscode.FileDecorationProvider
{
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (!isCloudLinkFilename(uri.path)) return undefined;
    return new vscode.FileDecoration('☁', 'Bordje Cloud board link');
  }
}

interface LinkViewState {
  title: string;
  message: string;
  url?: string;
  actions: {
    id: 'signIn' | 'openBrowser' | 'retry' | 'openText';
    label: string;
    primary?: boolean;
  }[];
}

function renderLinkHtml(state: LinkViewState): string {
  const nonce = randomBytes(16).toString('hex');
  const buttons = state.actions
    .map(
      (action) =>
        `<button type="button" data-action="${action.id}"${action.primary ? ' class="primary"' : ''}>${escapeHtml(action.label)}</button>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
<title>${escapeHtml(state.title)}</title>
<style nonce="${nonce}">
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    box-sizing: border-box;
    font-family: var(--vscode-font-family, sans-serif);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
  }
  .card {
    width: min(460px, 100%);
    padding: 24px;
    border-radius: 10px;
    border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    background: var(--vscode-sideBar-background, var(--vscode-editor-background));
    display: grid;
    gap: 12px;
  }
  h1 { margin: 0; font-size: 18px; }
  p { margin: 0; line-height: 1.5; color: var(--vscode-descriptionForeground, inherit); }
  code { word-break: break-all; font-size: 12px; color: var(--vscode-descriptionForeground, inherit); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
  button {
    padding: 7px 14px;
    border-radius: 6px;
    border: 1px solid var(--vscode-button-border, transparent);
    background: var(--vscode-button-secondaryBackground, rgba(128, 128, 128, 0.25));
    color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
    cursor: pointer;
    font: inherit;
  }
  button.primary {
    background: var(--vscode-button-background, #0969da);
    color: var(--vscode-button-foreground, #ffffff);
  }
</style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(state.title)}</h1>
    <p>${escapeHtml(state.message)}</p>
    ${state.url ? `<code>${escapeHtml(state.url)}</code>` : ''}
    <div class="actions">${buttons}</div>
  </main>
  <script nonce="${nonce}">
    const api = acquireVsCodeApi();
    for (const button of document.querySelectorAll('button[data-action]')) {
      button.addEventListener('click', () => {
        api.postMessage({ type: button.dataset.action });
      });
    }
  </script>
</body>
</html>`;
}

export interface CloudLinkEditorHooks {
  origin: string;
  isSignedIn: () => boolean;
  openBoard: (boardId: string, linkUri: vscode.Uri) => Promise<void>;
  signIn: () => Promise<void>;
  onAuthChanged: vscode.Event<void>;
  rememberLink: (boardId: string, linkUri: vscode.Uri) => void;
}

export class CloudLinkEditor implements vscode.CustomTextEditorProvider {
  constructor(private readonly hooks: CloudLinkEditorHooks) {}

  resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
  ): void {
    panel.webview.options = { enableScripts: true };
    let disposed = false;
    let generation = 0;
    let activeTarget: { boardId: string; url: string } | undefined;

    const show = (state: LinkViewState) => {
      if (disposed) return;
      panel.webview.html = renderLinkHtml(state);
    };

    const attemptOpen = async () => {
      if (disposed) return;
      const token = ++generation;
      let parsed: { boardId: string; url: string };
      try {
        parsed = parseCloudLink(document.getText(), this.hooks.origin);
      } catch (error) {
        activeTarget = undefined;
        show({
          title: 'Invalid Bordje Cloud link',
          message:
            error instanceof Error
              ? error.message
              : 'This file does not contain a valid Bordje Cloud board URL.',
          actions: [{ id: 'openText', label: 'Open as Text', primary: true }],
        });
        return;
      }
      activeTarget = parsed;
      this.hooks.rememberLink(parsed.boardId, document.uri);
      if (!this.hooks.isSignedIn()) {
        show({
          title: 'Sign in to Bordje Cloud',
          message:
            'Connect your Bordje Cloud account to open this live board in VS Code, or view it in your browser.',
          url: parsed.url,
          actions: [
            { id: 'signIn', label: 'Sign In to Bordje Cloud', primary: true },
            { id: 'openBrowser', label: 'Open in Browser' },
          ],
        });
        return;
      }
      show({
        title: 'Opening cloud board…',
        message: 'Connecting to Bordje Cloud.',
        url: parsed.url,
        actions: [{ id: 'openBrowser', label: 'Open in Browser' }],
      });
      try {
        await this.hooks.openBoard(parsed.boardId, document.uri);
        if (!disposed && token === generation)
          setTimeout(() => {
            if (!disposed && token === generation) panel.dispose();
          }, 0);
      } catch (error) {
        if (disposed || token !== generation) return;
        if (error instanceof ApiError && error.status === 401) {
          show({
            title: 'Sign in to Bordje Cloud',
            message:
              'Your session ended. Sign in again to open this live board in VS Code.',
            url: parsed.url,
            actions: [
              {
                id: 'signIn',
                label: 'Sign In to Bordje Cloud',
                primary: true,
              },
              { id: 'openBrowser', label: 'Open in Browser' },
            ],
          });
          return;
        }
        if (
          error instanceof ApiError &&
          (error.status === 403 || error.status === 404)
        ) {
          show({
            title: 'Permission required',
            message:
              'You do not have access to this board with your current VS Code account. Request access in the browser or retry.',
            url: parsed.url,
            actions: [
              {
                id: 'openBrowser',
                label: 'Open in Browser to Request Access',
                primary: true,
              },
              { id: 'retry', label: 'Retry' },
            ],
          });
          return;
        }
        show({
          title: 'Could not open cloud board',
          message:
            error instanceof Error
              ? error.message
              : 'Unable to reach Bordje Cloud.',
          url: parsed.url,
          actions: [
            { id: 'retry', label: 'Retry', primary: true },
            { id: 'openBrowser', label: 'Open in Browser' },
          ],
        });
      }
    };

    const subscriptions: vscode.Disposable[] = [
      panel.webview.onDidReceiveMessage((message: unknown) => {
        if (
          !message ||
          typeof message !== 'object' ||
          typeof (message as { type?: unknown }).type !== 'string'
        )
          return;
        const type = (message as { type: string }).type;
        if (type === 'signIn') {
          void this.hooks.signIn().catch((error: unknown) => {
            void vscode.window.showErrorMessage(
              'Bordje: ' +
                (error instanceof Error ? error.message : 'Sign-in failed.'),
            );
          });
        } else if (type === 'openBrowser' && activeTarget) {
          void vscode.env.openExternal(vscode.Uri.parse(activeTarget.url));
        } else if (type === 'retry') {
          void attemptOpen();
        } else if (type === 'openText') {
          void vscode.commands.executeCommand(
            'vscode.openWith',
            document.uri,
            'default',
          );
        }
      }),
      this.hooks.onAuthChanged(() => {
        if (activeTarget) void attemptOpen();
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() === document.uri.toString())
          void attemptOpen();
      }),
    ];
    panel.onDidDispose(() => {
      disposed = true;
      ++generation;
      for (const disposable of subscriptions) disposable.dispose();
    });

    void attemptOpen();
  }
}
