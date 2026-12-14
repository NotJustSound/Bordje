import { useEffect, useState } from 'react';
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
}: {
  axis: 'width' | 'height';
  visual: ObjectVisual;
  disabled: boolean;
  canAuto: boolean;
  auto: boolean;
  varied: boolean;
  modeMixed: boolean;
  update(changes: Partial<ObjectVisual>): void;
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
  // Refresh external size changes without discarding input on unrelated renders.
  useEffect(
    () => setDraft(varied ? '' : String(dimension)),
    [dimension, axis, varied],
  );
  const commit = () => {
    const value = Number(draft);
    if (
      Number.isFinite(value) &&
      value >= 40 &&
      (varied || value !== dimension)
    )
      update({ [axis]: value });
    else setDraft(varied ? '' : String(dimension));
  };
  return (
    <div className="dimension-settings">
      <label>
        {auto ? `Minimum ${axis}` : title}
        <input
          type="number"
          min={40}
          aria-label={`Object ${axis}`}
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>
      {canAuto && (
        <button
          type="button"
          aria-label={`Auto ${axis}`}
          aria-pressed={modeMixed ? 'mixed' : auto}
          disabled={disabled}
          onClick={() =>
            update({
              [`${axis}Mode`]: auto && !modeMixed ? 'fixed' : 'auto',
            })
          }
        >
          Auto
        </button>
      )}
    </div>
  );
}
