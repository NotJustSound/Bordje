import { useContext, useEffect, useState, useRef } from 'react';
import {
  defaultHotkeys,
  eventStroke,
  type HotkeyAction,
  hotkeyCatalog,
  parseHotkeys,
  type Hotkeys,
} from '../../board/protocol/hotkeys';
import { SettingsEdit, useDelayedEdit } from './settings-edit';

function category(id: HotkeyAction) {
  if (
    id.startsWith('navigate.') ||
    id.startsWith('selectConnection.') ||
    id === 'selectAll' ||
    id === 'cancel'
  )
    return 'Canvas navigation';
  if (id.startsWith('move')) return 'Move selection';
  if (id.startsWith('sibling.')) return 'Add touching objects';
  if (id.startsWith('connected.')) return 'Add connected objects';
  if (id.startsWith('addToolbar.')) return 'Add from toolbar';
  if (id === 'copy' || id === 'copySelection' || id === 'paste')
    return 'Clipboard';
  return 'Editing';
}
const groups = new Map<string, typeof hotkeyCatalog>();
for (const entry of hotkeyCatalog) {
  const key = category(entry.id);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key)!.push(entry);
}

function ListenButton({
  label,
  disabled,
  record,
}: {
  label: string;
  disabled: boolean;
  record(binding: string): void;
}) {
  const [first, setFirst] = useState<string>();
  const timer = useRef<number>(undefined);
  const listening = first !== undefined;
  function stop() {
    window.clearTimeout(timer.current);
    setFirst(undefined);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  function finish(binding: string) {
    stop();
    record(binding);
  }
  return (
    <button
      type="button"
      className="listen-button"
      aria-label={`Listen for ${label}`}
      aria-pressed={listening}
      disabled={disabled}
      title={
        listening
          ? 'Escape cancels. A single shortcut completes after two seconds.'
          : 'Record a shortcut or two-step sequence'
      }
      onBlur={stop}
      onClick={() => {
        if (first) finish(first);
        else setFirst(listening ? undefined : '');
      }}
      onKeyDown={(event) => {
        if (!listening) return;
        event.preventDefault();
        event.stopPropagation();
        if (
          event.repeat ||
          ['Control', 'Meta', 'Shift', 'Alt', 'AltGraph'].includes(event.key)
        )
          return;
        if (event.key === 'Escape') {
          stop();
          return;
        }
        const stroke = eventStroke(event);
        if (first) finish(first + ' ' + stroke);
        else {
          setFirst(stroke);
          timer.current = window.setTimeout(() => finish(stroke), 2000);
        }
      }}
    >
      {listening ? (first ? first + ' …' : 'Listening…') : 'Listen'}
    </button>
  );
}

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
      <div className="hotkey-actions">
        <p>
          Choose <strong>Listen</strong> and press one or two shortcuts. Escape
          cancels.
        </p>
        <button
          type="button"
          disabled={disabled}
          onClick={() => change({ ...defaultHotkeys }, true)}
        >
          Reset hotkeys to defaults
        </button>
      </div>
      <details>
        <summary>Typing shortcuts</summary>
        <p>
          Use Mod for Ctrl or Cmd. Combine keys with +, separate alternatives
          with commas and two steps with a space (h ArrowRight). Type Plus,
          Comma, Space or Escape for those keys. Clear a field to disable its
          action.
        </p>
      </details>
      {validation && <p role="alert">{validation}</p>}
      {Array.from(groups, ([title, entries]) => (
        <section className="hotkey-group" aria-label={title} key={title}>
          <h3>{title}</h3>
          {entries.map(({ id, label, binding }) => (
            <div key={id} className="hotkey-row">
              <label htmlFor={'binding-' + id}>{label}</label>
              <div className="hotkey-input">
                <input
                  id={'binding-' + id}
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
                  onChange={(event) =>
                    change({ ...draft, [id]: event.target.value })
                  }
                />
                <ListenButton
                  label={label}
                  disabled={disabled}
                  record={(value) => change({ ...draft, [id]: value }, true)}
                />
              </div>
              <small>Default: {binding}</small>
            </div>
          ))}
        </section>
      ))}
    </section>
  );
}
