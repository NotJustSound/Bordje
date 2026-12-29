import { useEffect, useRef, useState } from 'react';
import type { ObjectVisual } from '../../board/model';

export function DimensionSettings({
  axis,
  visual,
  disabled,
  canAuto,
  auto,
  varied,
  modeMixed,
  update,
  close,
}: {
  axis: 'width' | 'height';
  visual: ObjectVisual;
  disabled: boolean;
  canAuto: boolean;
  auto: boolean;
  varied: boolean;
  modeMixed: boolean;
  update(changes: Partial<ObjectVisual>): void;
  close?: () => void;
}) {
  const title = axis === 'width' ? 'Width' : 'Height';
  const property =
    visual[`${axis}Mode`] === 'auto'
      ? axis === 'width'
        ? 'minWidth'
        : 'minHeight'
      : axis;
  const dimension = visual[property] ?? visual[axis];
  const [draft, setDraft] = useState(varied ? '' : String(dimension));
  const inputRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const skipBlur = useRef(false);
  // Refresh external size changes without discarding input on unrelated renders.
  useEffect(
    () => setDraft(varied ? '' : String(dimension)),
    [dimension, axis, varied],
  );
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);
  useEffect(() => {
    if (!disabled && refocus.current) {
      refocus.current = false;
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    }
  }, [disabled, auto, dimension]);
  const toggleAuto = () => {
    refocus.current = true;
    update({ [`${axis}Mode`]: auto && !modeMixed ? 'fixed' : 'auto' });
  };
  const commit = () => {
    const value = Number(draft);
    if (
      Number.isFinite(value) &&
      value >= 40 &&
      (varied || value !== dimension)
    ) {
      update({ [axis]: value });
      return true;
    }
    setDraft(varied ? '' : String(dimension));
    return false;
  };
  return (
    <div
      className="dimension-settings"
      onKeyDown={(event) => {
        if (
          canAuto &&
          !disabled &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          event.key.toLowerCase() === 'a'
        ) {
          event.preventDefault();
          event.stopPropagation();
          toggleAuto();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          skipBlur.current = true;
          setDraft(varied ? '' : String(dimension));
          close?.();
        }
      }}
    >
      <label>
        {auto ? `Minimum ${axis}` : title}
        <input
          ref={inputRef}
          type="number"
          min={40}
          aria-label={`Object ${axis}`}
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (!skipBlur.current && !refocus.current) commit();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              if (commit()) refocus.current = true;
            }
          }}
        />
      </label>
      {canAuto && (
        <button
          type="button"
          aria-label={`Auto ${axis}`}
          title="Toggle Auto (A)"
          aria-pressed={modeMixed ? 'mixed' : auto}
          disabled={disabled}
          onClick={toggleAuto}
        >
          Auto
        </button>
      )}
    </div>
  );
}
