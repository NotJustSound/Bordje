import { useContext, useEffect, useState } from 'react';
import {
  defaultHotkeys,
  hotkeyCatalog,
  parseHotkeys,
  type Hotkeys,
} from '../../board/protocol/hotkeys';
import { SettingsEdit, useDelayedEdit } from './settings-edit';

export function HotkeySettingsEditor({
  hotkeys,
  disabled,
}: {
  hotkeys: Hotkeys;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState(hotkeys);
  const signature = JSON.stringify(hotkeys);
  useEffect(() => setDraft(hotkeys), [signature]);
  let validation: string | undefined;
  try {
    parseHotkeys(draft);
  } catch (error) {
    validation = error instanceof Error ? error.message : String(error);
  }

  const edit = useContext(SettingsEdit);
  const delay = useDelayedEdit();
  function change(next: Hotkeys, immediate = false) {
    setDraft(next);
    delay.cancel();
    let parsed: Hotkeys;
    try {
      parsed = parseHotkeys(next);
    } catch {
      return;
    }
    if (JSON.stringify(parsed) === signature) return;
    const commit = () =>
      edit(
        { type: 'setHotkeys', hotkeys: parsed, expected: hotkeys },
        { type: 'setHotkeys', hotkeys, expected: parsed },
      );
    if (immediate) commit();
    else delay.schedule(commit);
  }
  return (
    <section className="settings-section" aria-label="Hotkeys">
      <p>
        Use Mod for Ctrl on Windows/Linux or Cmd on macOS. Combine keys with +,
        separate alternatives with commas, and two-step sequences with a space
        (for example h ArrowRight). Use Plus, Comma or Space for those keys.
        Clear a binding to disable it. Sequences expire after two seconds.
      </p>
      <p>
        Canvas hotkeys leave text fields and settings controls to their normal
        keyboard behavior. Adding or navigating objects requires one selected
        object and canvas focus.
      </p>
      <button
        type="button"
        disabled={disabled}
        onClick={() => change({ ...defaultHotkeys }, true)}
      >
        Reset hotkeys to defaults
      </button>
      {validation && <p role="alert">{validation}</p>}
      {hotkeyCatalog.map(({ id, label, binding }) => (
        <label key={id}>
          {label}
          <input
            aria-label={label}
            value={draft[id]}
            placeholder="Disabled"
            readOnly={disabled}
            onBlur={(event) => {
              if (!(
                event.relatedTarget instanceof HTMLInputElement &&
                event.currentTarget
                  .closest('.settings-section')
                  ?.contains(event.relatedTarget)
              ))
                delay.flush();
            }}
            maxLength={200}
            onChange={(event) => change({ ...draft, [id]: event.target.value })}
          />
          <small>Default: {binding}</small>
        </label>
      ))}
    </section>
  );
}
