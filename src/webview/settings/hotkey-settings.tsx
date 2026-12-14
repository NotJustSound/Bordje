import { useEffect, useState } from 'react';
import {
  defaultHotkeys,
  hotkeyCatalog,
  parseHotkeys,
  type Hotkeys,
} from '../../board/protocol/hotkeys';
import { useSettingsDraft } from './settings-drafts';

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
  useSettingsDraft(JSON.stringify(draft) !== signature, () => [
    { type: 'setHotkeys', hotkeys: parseHotkeys(draft), expected: hotkeys },
  ]);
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
        onClick={() => setDraft({ ...defaultHotkeys })}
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
            disabled={disabled}
            maxLength={200}
            onChange={(event) =>
              setDraft({ ...draft, [id]: event.target.value })
            }
          />
          <small>Default: {binding}</small>
        </label>
      ))}
    </section>
  );
}
