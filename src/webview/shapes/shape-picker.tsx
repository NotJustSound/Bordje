import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import {
  basicShapes,
  flowchartShapes,
  shapeName,
  flowchartDescriptions,
  type Shape,
} from '../../board/rendering/shapes';
import { useThemedStyle } from '../controls/theme-colours';
import type { Intent, HostMessage } from '../../board/protocol/messages';
import { ShapeContext } from './shape-library';
import { ShapeArtwork } from './shape-artwork';

export function ShapePicker({
  value,
  disabled,
  label,
  change,
  send,
  fill,
  varied = false,
  lockedReason,
  triggerRef,
}: {
  fill: string;
  value: Shape;
  varied?: boolean;
  lockedReason?: string;
  disabled: boolean;
  label: string;
  change(shape: Shape): void;
  send(intent: Intent): void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const library = useContext(ShapeContext);
  const importing = useRef(false);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const colors = useThemedStyle(fill);
  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
      const target =
        dialog.current?.querySelector<HTMLButtonElement>(
          '.shape-selection-grid button[aria-pressed="true"]:not(:disabled)',
        ) ??
        dialog.current?.querySelector<HTMLButtonElement>(
          '.shape-selection-grid button:not(:disabled)',
        );
      target?.focus({ preventScroll: true });
    } else dialog.current?.close();
  }, [open]);
  const changeRef = useRef(change);
  changeRef.current = change;
  useEffect(() => {
    const receive = (event: MessageEvent<HostMessage>) => {
      if (!importing.current || event.data.type !== 'result') return;
      importing.current = false;
      const id = event.data.importedShapeId;
      if (id && !event.data.error) queueMicrotask(() => changeRef.current(id));
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  const groups = [
    { name: 'Basic', ids: basicShapes },
    { name: 'Flowchart', ids: flowchartShapes },
    ...(library.shapes.length
      ? [{ name: 'Custom', ids: library.shapes.map((shape) => shape.id) }]
      : []),
  ];
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={
          lockedReason
            ? 'shape-picker-preview shape-locked'
            : 'shape-picker-preview'
        }
        aria-label={label}
        data-mixed={varied || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={
          lockedReason ??
          `Change shape: ${varied ? 'Mixed' : shapeName(value, library.shapes)}`
        }
        aria-description={lockedReason}
        aria-disabled={!!lockedReason || undefined}
        disabled={disabled}
        onClick={() => {
          if (!lockedReason) setOpen(true);
        }}
      >
        {varied ? (
          <span className="shape-picker-varied">Mixed</span>
        ) : (
          <ShapeArtwork shape={value} border="currentColor" outlineOnly />
        )}
      </button>
      <dialog
        ref={dialog}
        className="shape-selection"
        aria-label="Select shape"
        onCancel={() => {
          setOpen(false);
        }}
        onClose={(event) => {
          // Native close events are queued and can arrive after reopening.
          if (!event.currentTarget.open) setOpen(false);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (
            !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
              event.key,
            )
          )
            return;
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              '.shape-selection-grid button:not(:disabled)',
            ),
          );
          const index = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          if (index < 0 || !buttons.length) return;
          event.preventDefault();
          const step =
            event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
          buttons[(index + step + buttons.length) % buttons.length].focus();
        }}
      >
        <div className="shape-selection-heading">
          <h2>Select shape</h2>
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
        {groups.map((group) => (
          <fieldset key={group.name} className="shape-group">
            <legend>{group.name}</legend>
            <div className="shape-selection-grid">
              {group.ids.map((id) => (
                <button
                  type="button"
                  key={id}
                  disabled={disabled}
                  aria-pressed={!varied && id === value}
                  title={
                    flowchartDescriptions[
                      id as keyof typeof flowchartDescriptions
                    ]
                  }
                  onClick={() => {
                    change(id);
                    setOpen(false);
                  }}
                >
                  <span className="shape-selection-artwork">
                    <ShapeArtwork
                      shape={id}
                      fill={colors.fill}
                      border={colors.border}
                    />
                  </span>
                  <span>{shapeName(id, library.shapes)}</span>
                </button>
              ))}
            </div>
          </fieldset>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            importing.current = true;
            setOpen(false);
            send({ type: 'importSvg' });
          }}
        >
          Import custom SVG…
        </button>
      </dialog>
    </>
  );
}
