import { useFittedComment } from './fitted-comment';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionsContext } from '../canvas/canvas-actions';

export function ObjectComment({
  id,
  comment,
  selected,
  readOnly = false,
  onClose,
}: {
  id: string;
  comment: string;
  selected: boolean;
  readOnly?: boolean;
  onClose?: () => void;
}) {
  const actions = useContext(ActionsContext);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(comment);
  const session = useRef<{ comment: string; revision: number }>(undefined);
  const { input, panel, button } = useFittedComment(
    id,
    open && selected,
    draft,
  );
  const finish = useCallback(
    (cancel = false) => {
      const original = session.current;
      session.current = undefined;
      setOpen(false);
      if (original && !cancel && draft !== original.comment)
        actions.operate(
          { type: 'updateObject', id, changes: { comment: draft } },
          original.revision,
        );
    },
    [actions, draft, id],
  );
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => () => finishRef.current(), []);
  useEffect(() => {
    if (!selected && open) finish();
  }, [selected, open, finish]);
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  const label = readOnly
    ? 'View comment'
    : comment
      ? 'Edit comment'
      : 'Add comment';
  return (
    <>
      {selected && (!readOnly || comment) && (
        <button
          ref={button}
          className={`object-comment-button nodrag nopan ${comment ? 'has-comment' : ''}`}
          aria-label={label}
          title={label}
          aria-expanded={open}
          disabled={!readOnly && actions.disabled}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (open) {
              finish();
              return;
            }
            session.current = { comment, revision: actions.revision() };
            setDraft(comment);
            setOpen(true);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 3H4a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h4v4l5-4h7a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1Z" />
            <path d="M7 8h10M7 12h7" />
          </svg>
        </button>
      )}
      {open &&
        selected &&
        createPortal(
          <div
            ref={panel}
            className="object-comment-editor nodrag nopan nowheel"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <label htmlFor={`comment-${id}`}>Comment</label>
            <textarea
              ref={input}
              id={`comment-${id}`}
              aria-label="Object comment"
              value={draft}
              readOnly={readOnly}
              disabled={!readOnly && actions.disabled}
              placeholder="Write a comment…"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => finish()}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  finish(true);
                  if (onClose) onClose();
                  else button.current?.focus();
                }
              }}
            />
            {!readOnly && <small>Click away to save · Escape to cancel</small>}
          </div>,
          document.body,
        )}
    </>
  );
}
