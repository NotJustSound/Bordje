import { textSizePixels } from '../../board/rendering/text-formatting';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useInternalNode } from '@xyflow/react';
import type { ObjectVisual } from '../../board/model';
import { ActionsContext } from '../canvas/canvas-actions';

export function textStyle(visual: ObjectVisual) {
  return {
    fontSize: textSizePixels(visual.textSize),
    textAlign: visual.textAlign,
    fontWeight: visual.bold ? 'bold' : 'normal',
    fontStyle: visual.italic ? 'italic' : 'normal',
    textDecoration: visual.underline ? 'underline' : 'none',
  };
}
export function InlineText({
  id,
  text,
  visual,
}: {
  id: string;
  text: string;
  visual?: ObjectVisual;
}) {
  const actions = useContext(ActionsContext);
  const [draft, setDraft] = useState(text);
  const revision = useRef(actions.revision());
  const cancelled = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const node = useInternalNode(id);
  const measured =
    !visual || (!!node?.measured.width && !!node.measured.height);
  useEffect(() => {
    // New React Flow nodes are hidden until their first measurement finishes.
    if (!measured) return;
    const frame = requestAnimationFrame(() =>
      input.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [measured]);
  useLayoutEffect(() => {
    if (!input.current) return;
    const textarea = input.current;
    const fit = () => {
      textarea.style.height = '0px';
      textarea.style.height = `${textarea.scrollHeight}px`;
    };
    fit();
    // Width changes can rewrap the draft without changing its contents.
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      fit();
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [draft, visual]);
  return (
    <>
      <textarea
        ref={input}
        rows={1}
        aria-label={visual ? 'Object text' : 'Connection text'}
        className="inline-text nodrag nopan nowheel"
        style={visual ? textStyle(visual) : undefined}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (visual) actions.previewText(id, e.target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'F2') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            cancelled.current = true;
            actions.edit();
          }
        }}
        onBlur={() => {
          if (!cancelled.current && draft !== text)
            actions.operate(
              visual
                ? { type: 'updateObject', id, changes: { text: draft } }
                : { type: 'updateConnector', id, changes: { label: draft } },
              revision.current,
            );
          actions.edit();
        }}
      />
    </>
  );
}
