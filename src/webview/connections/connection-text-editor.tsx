import { useStoreApi } from '@xyflow/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ConnectorVisual } from '../../board/model';
import { connectionLabelRegistry } from './connection-labels';
import { EdgeLabelRenderer } from '../canvas/portal-roots';

export function ConnectionTextEditor({
  id,
  text,
  x,
  y,
  visual,
  zIndex,
  revision,
  commit,
  finish,
}: {
  id: string;
  text: string;
  x: number;
  y: number;
  visual?: ConnectorVisual;
  zIndex?: number;
  revision(): number;
  commit(label: string, revision: number): void;
  finish(): void;
}) {
  const [draft, setDraft] = useState(text);
  const initialRevision = useRef(revision());
  const cancelled = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const store = useStoreApi();
  const registry = connectionLabelRegistry(store.getState);
  const subscribeDisplay = useCallback(
    (listener: () => void) => registry.subscribeEdge(id, listener),
    [registry, id],
  );
  const getDisplaySnapshot = useCallback(
    () => registry.snapshotEdge(id),
    [registry, id],
  );
  const display = useSyncExternalStore(subscribeDisplay, getDisplaySnapshot);
  const offsetX = visual?.labelOffset?.x ?? 0;
  const offsetY = visual?.labelOffset?.y ?? 0;
  const vertical = visual?.labelOrientation === 'vertical';
  useLayoutEffect(() => {
    const textarea = input.current!;
    // Measure unscaled text, then fit the field before publishing its shaft gap.
    textarea.parentElement!.style.width = `${Math.max(1, mirror.current!.offsetWidth)}px`;
    textarea.style.height = '0px';
    textarea.style.height = `${textarea.scrollHeight}px`;
    const width = textarea.offsetWidth + 12;
    const height = textarea.offsetHeight + 8;
    return registry.label(id, {
      text: draft,
      point: { x: x + offsetX, y: y + offsetY },
      anchor: { x, y },
      width: vertical ? height : width,
      height: vertical ? width : height,
      detached: Math.hypot(offsetX, offsetY) > 0,
      vertical,
    });
  }, [registry, id, draft, x, y, offsetX, offsetY, vertical]);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      input.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  const point = display?.point ?? { x: x + offsetX, y: y + offsetY };
  return (
    <EdgeLabelRenderer>
      <div
        className="connection-text-editor"
        style={{
          zIndex,
          transform: `translate(-50%, -50%) translate(${point.x}px, ${point.y}px)${vertical ? ' rotate(-90deg)' : ''}`,
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <span
          ref={mirror}
          aria-hidden="true"
          style={{
            position: 'absolute',
            visibility: 'hidden',
            whiteSpace: 'pre',
            width: 'max-content',
            pointerEvents: 'none',
          }}
        >
          {draft || '\u200b'}
        </span>
        <textarea
          ref={input}
          rows={1}
          aria-label="Connection text"
          className="inline-text nodrag nopan nowheel"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'F2') {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              cancelled.current = true;
              finish();
            }
          }}
          onBlur={() => {
            if (!cancelled.current && draft !== text)
              commit(draft, initialRevision.current);
            finish();
          }}
        />
      </div>
    </EdgeLabelRenderer>
  );
}
