import { useEffect, useState } from 'react';
import type { Intent } from '../../board/protocol/messages';
import { useSettingsDraft } from './settings-drafts';

export function GridSettingsEditor({
  width,
  disabled,
  send,
}: {
  width: number;
  disabled: boolean;
  send(intent: Intent): void;
}) {
  const [draft, setDraft] = useState(String(width));
  useEffect(() => setDraft(String(width)), [width]);
  const value = Number(draft);
  const valid = Number.isInteger(value) && value >= 1 && value <= 200;
  useSettingsDraft(value !== width, () => {
    if (!valid)
      throw new Error('Grid width must be a whole number from 1 to 200.');
    return [{ type: 'setGridWidth', width: value }];
  });
  return (
    <section className="settings-section" aria-label="Grid">
      <h3>Grid</h3>
      <label>
        Grid width
        <input
          type="number"
          min={1}
          max={200}
          step={1}
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <p>Spacing in board units for background dots, movement and resizing.</p>
      <button
        type="button"
        disabled={disabled || !valid}
        onClick={() => send({ type: 'setGridWidth', width: value })}
      >
        Save grid width
      </button>
    </section>
  );
}
