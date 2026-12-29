import { useEffect, useRef } from 'react';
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
  const lineInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    lineInput.current?.focus({ preventScroll: true });
    lineInput.current?.select();
  }, []);
  return (
    <div className="object-links">
      <p className="linked-path">{object.file}</p>
      <form
        key={JSON.stringify([object.id, object.file, object.fileTarget])}
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const line = Number(fields.get('line'));
          const text = String(fields.get('text')).trim();
          send({
            type: 'operation',
            operation: {
              type: 'setFileTarget',
              id: object.id,
              target:
                line || text
                  ? { ...(line ? { line } : {}), ...(text ? { text } : {}) }
                  : undefined,
            },
          });
        }}
      >
        <label>
          Line
          <input
            ref={lineInput}
            type="number"
            name="line"
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            placeholder="Optional"
            defaultValue={object.fileTarget?.line}
            disabled={disabled}
          />
        </label>
        <label>
          Find text
          <input
            name="text"
            maxLength={512}
            placeholder="e.g. function calculateTotal("
            defaultValue={object.fileTarget?.text}
            disabled={disabled}
          />
        </label>
        <small>
          Opens the closest exact match to the line. Leave both blank to link
          the whole file.
        </small>
        <button type="submit" disabled={disabled}>
          Save location
        </button>
      </form>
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
