import { createContext, useContext } from 'react';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { SettingsEdit } from './settings-edit';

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
  const edit = useContext(SettingsEdit);
  const toggles = [
    ['showLegend', 'Show Legend'],
    ['bundleConnections', 'Bundle overlapping connections'],
  ] as const;
  return (
    <section className="ui-display-settings" aria-label="Canvas display">
      <h3>Canvas display</h3>
      {toggles.map(([key, label]) => (
        <button
          key={key}
          className="toolbar-button"
          title={label}
          aria-label={label}
          disabled={disabled}
          aria-pressed={preferences[key]}
          onClick={() =>
            edit(
              {
                type: 'setUiPreferences',
                ...preferences,
                [key]: !preferences[key],
              },
              { type: 'setUiPreferences', ...preferences },
            )
          }
        >
          {key === 'showLegend' ? (
            <ToolbarIcon name="legend" />
          ) : (
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path
                d={
                  preferences.bundleConnections
                    ? 'M2 5h4l7 7h9m-4-4 4 4-4 4M2 19h4l7-7'
                    : 'M2 6h20m-4-4 4 4-4 4M2 18h20m-4-4 4 4-4 4'
                }
              />
            </svg>
          )}
        </button>
      ))}
    </section>
  );
}
