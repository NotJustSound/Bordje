export type SelectionTab = 'objects' | 'relationships';

export function SelectionTabs({
  active,
  objects,
  relationships,
  change,
}: {
  active: SelectionTab;
  objects: boolean;
  relationships: boolean;
  change(tab: SelectionTab): void;
}) {
  return (
    <div className="selection-tabs-row">
      <div
        role="tablist"
        className="selection-tabs"
        aria-label="Selection properties"
      >
        {(['objects', 'relationships'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            disabled={tab === 'objects' ? !objects : !relationships}
            aria-selected={active === tab}
            onClick={() => change(tab)}
            onKeyDown={(event) => {
              if (
                objects &&
                relationships &&
                ['ArrowLeft', 'ArrowRight'].includes(event.key)
              ) {
                event.preventDefault();
                change(tab === 'objects' ? 'relationships' : 'objects');
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLButtonElement>(
                      '.selection-tabs [aria-selected="true"]',
                    )
                    ?.focus(),
                );
              }
            }}
          >
            {tab === 'objects' ? 'Objects' : 'Relationships'}
          </button>
        ))}
      </div>
    </div>
  );
}

export function varied<T>(items: readonly T[], value: (item: T) => unknown) {
  return (
    items.length > 1 && items.some((item) => value(item) !== value(items[0]))
  );
}
