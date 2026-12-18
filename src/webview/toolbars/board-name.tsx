import { hasWorkspace } from '../vscode-api';
import { useEffect, useState } from 'react';

export function BoardName({
  name,
  revision,
  disabled,
  rename,
}: {
  name: string;
  revision: number;
  disabled: boolean;
  rename(name: string, revision: number): void;
}) {
  const [draft, setDraft] = useState<{
    name: string;
    revision: number;
    submitted?: boolean;
  }>();

  // Keep the input until the host publishes the accepted or original name.
  useEffect(() => {
    if (draft?.submitted && !disabled) setDraft(undefined);
  }, [draft, disabled]);

  if (!draft)
    return (
      <button
        type="button"
        className="board-name"
        title={
          hasWorkspace
            ? 'Double-click to rename this board and its file'
            : 'Double-click to rename this board and future downloads'
        }
        disabled={disabled}
        onClick={(event) => {
          // Keyboard activation produces a click with detail zero.
          if (event.detail === 2 || event.detail === 0)
            setDraft({ name, revision });
        }}
      >
        {name}
      </button>
    );

  return (
    <input
      className="board-name"
      aria-label="Board name"
      autoFocus
      defaultValue={draft.name}
      disabled={disabled}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => {
        const next = event.currentTarget.value.trim();
        if (disabled || next === draft.name) {
          setDraft(undefined);
          return;
        }
        setDraft({ ...draft, submitted: true });
        rename(next, draft.revision);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.currentTarget.value = draft.name;
          event.currentTarget.blur();
        }
      }}
    />
  );
}
