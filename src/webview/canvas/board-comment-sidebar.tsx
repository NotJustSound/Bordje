import {
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { ActionsContext } from './canvas-actions';

export function BoardCommentSidebar({
  width,
  setWidth,
  close,
  comment,
}: {
  width: number;
  setWidth: Dispatch<SetStateAction<number>>;
  close(): void;
  comment: string;
}) {
  const { disabled, revision, operate } = useContext(ActionsContext);
  const [draft, setDraft] = useState(comment);
  const editRevision = useRef(revision());
  const focused = useRef(false);
  const cancelled = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(comment);
  }, [comment]);
  const sidebarResize = useRef<
    { startX: number; startWidth: number } | undefined
  >(undefined);
  return (
    <aside
      id="right-sidebar"
      className="inspector"
      aria-label="Board comment"
      style={{ width: `${width}px` }}
    >
      <div className="inspector-heading">
        <span className="section-title" role="heading" aria-level={2}>
          Board Comment
        </span>
        <button
          className="inspector-close"
          type="button"
          aria-label="Close board comment"
          title="Close board comment"
          onClick={close}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <div
        className="sidebar-resize"
        role="separator"
        aria-label="Resize sidebar"
        aria-orientation="vertical"
        aria-valuemin={180}
        aria-valuemax={480}
        aria-valuenow={width}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          setWidth((width) =>
            Math.max(
              180,
              Math.min(480, width + (event.key === 'ArrowLeft' ? 16 : -16)),
            ),
          );
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          sidebarResize.current = {
            startX: event.clientX,
            startWidth: width,
          };
        }}
        onPointerMove={(event) => {
          const start = sidebarResize.current;
          if (!start) return;
          setWidth(
            Math.max(
              180,
              Math.min(480, start.startWidth + start.startX - event.clientX),
            ),
          );
        }}
        onPointerUp={() => {
          sidebarResize.current = undefined;
        }}
        onPointerCancel={() => {
          sidebarResize.current = undefined;
        }}
      />
      <div id="right-sidebar-content" className="inspector-content">
        <label>
          Board comment
          <textarea
            aria-label="Board comment"
            value={draft}
            disabled={disabled}
            onFocus={() => {
              focused.current = true;
              cancelled.current = false;
              editRevision.current = revision();
            }}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                cancelled.current = true;
                setDraft(comment);
                event.currentTarget.blur();
              }
            }}
            onBlur={() => {
              focused.current = false;
              if (!cancelled.current && draft !== comment)
                operate(
                  { type: 'setBoardComment', comment: draft },
                  editRevision.current,
                );
            }}
          />
        </label>
      </div>
    </aside>
  );
}
