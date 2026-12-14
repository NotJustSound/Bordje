import { createContext, useEffect, useState } from 'react';
import { useSettingsDraft } from './settings-drafts';

export const ConnectionBundlingContext = createContext(true);
export const defaultUiPreferences = {
  showLegend: true,
  bundleConnections: true,
};

export function UiSettingsEditor({
  preferences,
  disabled,
}: {
  preferences: typeof defaultUiPreferences;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState(preferences);
  useEffect(
    () => setDraft(preferences),
    [preferences.showLegend, preferences.bundleConnections],
  );
  useSettingsDraft(
    draft.showLegend !== preferences.showLegend ||
      draft.bundleConnections !== preferences.bundleConnections,
    () => [{ type: 'setUiPreferences', ...draft }],
  );
  return (
    <section className="ui-display-settings" aria-label="Canvas display">
      <h3>Canvas display</h3>
      <label>
        <input
          type="checkbox"
          checked={draft.showLegend}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, showLegend: event.target.checked })
          }
        />
        Show Legend
      </label>
      <p>
        Show the floating type catalog for selecting, placing and editing types.
      </p>
      <label>
        <input
          type="checkbox"
          checked={draft.bundleConnections}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, bundleConnections: event.target.checked })
          }
        />
        Bundle overlapping connections
      </label>
      <p>
        Align nearby parallel routes and show shared sections as colour bands.
        Turn off to draw each connection independently.
      </p>
    </section>
  );
}
