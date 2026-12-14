import type { AiEditSummary } from '../../board/ai/ai-edits';
export function AiChanges({
  edit,
  undo,
  undoDisabled,
  dismiss,
}: {
  edit: AiEditSummary;
  undo(): void;
  undoDisabled: boolean;
  dismiss(): void;
}) {
  return (
    <section className="ai-changes" aria-label="AI changes">
      <p role="status">{edit.explanation}</p>
      <div className="ai-change-buttons">
        <button
          onClick={undo}
          disabled={undoDisabled}
          aria-label="Undo AI changes"
          title={
            undoDisabled
              ? 'Use normal Undo to step back through subsequent edits.'
              : 'Undo the complete AI change'
          }
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <button
          onClick={dismiss}
          title="Accept AI changes"
          aria-label="Accept AI changes"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m4 12 5 5L20 6" />
          </svg>
        </button>
      </div>
    </section>
  );
}
