import { hasWorkspace } from '../vscode-api';
import type { CanvasObject } from '../../board/model';
import type { Intent } from '../../board/protocol/messages';
import { Icon } from './object-toolbar';

export function FileAttachment({
  object,
  disabled,
  send,
  close,
}: {
  object: CanvasObject;
  disabled: boolean;
  send(intent: Intent): void;
  close(): void;
}) {
  return (
    <div className="object-links">
      <p className="linked-path">{object.file}</p>
      <div className="file-attachment-actions">
        <button
          type="button"
          className="toolbar-button"
          aria-label="Replace file link"
          title="Replace file link"
          hidden={!hasWorkspace}
          disabled={disabled}
          onClick={() => send({ type: 'linkFile', ids: [object.id] })}
        >
          <Icon path="m8 13 8-8a3 3 0 0 1 4 4L9 20a5 5 0 0 1-7-7L13 2m-7 13 9-9" />
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-label="Open file"
          title="Open file"
          hidden={!hasWorkspace}
          disabled={disabled}
          onClick={() => send({ type: 'openFile', id: object.id })}
        >
          <Icon path="M14 3h7v7M21 3l-9 9M17 13v6H5V7h6" />
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-label="Remove file link"
          title="Remove file link"
          disabled={disabled}
          onClick={() => {
            close();
            send({ type: 'unlinkFile', id: object.id });
          }}
        >
          <Icon path="m18.84 12.25 1.78-1.78a4 4 0 0 0-5.66-5.66l-1.78 1.78M5.16 11.75l-1.78 1.78a4 4 0 0 0 5.66 5.66l1.78-1.78M8 8l8 8" />
        </button>
      </div>
    </div>
  );
}
