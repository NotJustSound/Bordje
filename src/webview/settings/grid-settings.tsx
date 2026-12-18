import { useContext, useEffect, useState } from 'react';
import { SettingsEdit, useDelayedEdit } from './settings-edit';

export function GridSettingsEditor({
  width,
  disabled,
}: {
  width: number;
  disabled: boolean;
}) {
  const edit = useContext(SettingsEdit);
  const delay = useDelayedEdit();
  const [draft, setDraft] = useState(String(width));
  useEffect(() => setDraft(String(width)), [width]);
  return (
    <label className="grid-setting">
      Grid width
      <input
        type="number"
        aria-label="Grid width"
        min={1}
        max={200}
        required
        value={draft}
        readOnly={disabled}
        onBlur={delay.flush}
        onChange={({ target }) => {
          setDraft(target.value);
          const next = target.valueAsNumber;
          delay.schedule(
            target.validity.valid && next !== width
              ? () =>
                  edit(
                    { type: 'setGridWidth', width: next },
                    { type: 'setGridWidth', width },
                  )
              : undefined,
          );
        }}
      />
      {(!Number.isInteger(Number(draft)) ||
        Number(draft) < 1 ||
        Number(draft) > 200) && (
        <span role="alert">Enter a whole number from 1 to 200.</span>
      )}
    </label>
  );
}
