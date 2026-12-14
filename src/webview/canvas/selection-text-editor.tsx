export interface SelectionText {
  ids: string[];
  text: string;
  x: number;
  y: number;
}
export function SelectionTextEditor({
  selectionText,
  setSelectionText,
  commit,
}: {
  selectionText: SelectionText;
  setSelectionText(value?: SelectionText): void;
  commit(text: string): void;
}) {
  return (
    <form
      className="selection-text-editor"
      role="dialog"
      aria-label="Edit text for selected objects"
      style={{ left: selectionText.x, top: selectionText.y }}
      onSubmit={(event) => {
        event.preventDefault();
        commit(selectionText.text);
        setSelectionText(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setSelectionText(undefined);
        }
      }}
    >
      <label>
        Text for selected objects
        <textarea
          autoFocus
          rows={3}
          value={selectionText.text}
          onChange={(event) =>
            setSelectionText({
              ...selectionText,
              text: event.target.value,
            })
          }
        />
      </label>
      <div className="selection-text-editor-actions">
        <button type="submit">Apply</button>
        <button type="button" onClick={() => setSelectionText(undefined)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
