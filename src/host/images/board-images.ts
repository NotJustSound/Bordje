import { randomUUID } from 'node:crypto';
import type * as vscode from 'vscode';
import { AiToolError } from '../../board/ai/errors';
import { imageLimits, type BoardImagePlan } from '../../board/images/types';
import type { ClientMessage } from '../../board/protocol/messages';

/** Bounded, revision-checked rendered canvas captures requested by AI clients. */
export class BoardImages {
  private readonly pending = new Map<
    string,
    {
      panel: vscode.WebviewPanel;
      resolve(data: string): void;
      reject(error: Error): void;
    }
  >();
  capture(
    panel: vscode.WebviewPanel,
    revision: number,
    plan: BoardImagePlan,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const requestId = randomUUID();
      const finish = (error?: Error, data?: string) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (error) reject(error);
        else resolve(data!);
      };
      const timer = setTimeout(
        () =>
          finish(
            new AiToolError(
              'image_timeout',
              'The canvas did not return an image in time.',
              'Show the board canvas and wait for rendering to finish before retrying.',
            ),
          ),
        8000,
      );
      this.pending.set(requestId, {
        panel,
        resolve: (data) => {
          const bytes = Buffer.from(data, 'base64');
          if (
            bytes.length > imageLimits.bytes ||
            bytes.length < 24 ||
            bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
            bytes.readUInt32BE(16) !== plan.width ||
            bytes.readUInt32BE(20) !== plan.height
          )
            finish(
              new AiToolError(
                'invalid_image',
                'The canvas returned an invalid or oversized image.',
                'Retry with a smaller crop after the canvas finishes rendering.',
              ),
            );
          else finish(undefined, data);
        },
        reject: (error) => finish(error),
      });
      void panel.webview
        .postMessage({ type: 'viewBoard', requestId, revision, plan })
        .then(
          (sent) => {
            if (!sent)
              finish(
                new Error('Show the board canvas before requesting an image.'),
              );
          },
          (error: unknown) =>
            finish(
              error instanceof Error
                ? error
                : new Error('Image request failed.'),
            ),
        );
    });
  }
  receive(
    panel: vscode.WebviewPanel,
    message: Extract<ClientMessage, { type: 'boardImage' }>,
  ): void {
    const request = this.pending.get(message.requestId);
    if (!request || request.panel !== panel) return;
    if (message.error)
      request.reject(
        new AiToolError(
          'image_unavailable',
          message.error,
          'Retry after the canvas is ready.',
        ),
      );
    else if (message.data) request.resolve(message.data);
  }
  disposePanel(panel: vscode.WebviewPanel): void {
    for (const [id, request] of this.pending)
      if (request.panel === panel) {
        this.pending.delete(id);
        request.reject(new Error('The board canvas was closed.'));
      }
  }
  dispose(): void {
    for (const request of this.pending.values())
      request.reject(new Error('Image capture was cancelled.'));
    this.pending.clear();
  }
}
