import type { ConnectorVisual } from '../../board/model';
type LineStyle = NonNullable<ConnectorVisual['lineStyle']>;
function StylePreview({ style }: { style: LineStyle }) {
  return (
    <svg viewBox="0 0 48 24" aria-hidden="true">
      <path
        d="M3 12H45"
        strokeDasharray={
          style === 'striped' ? '8 5' : style === 'dotted' ? '1 5' : undefined
        }
      />
    </svg>
  );
}

export function LineStyleButton({
  label,
  value,
  expanded,
  disabled,
  toggle,
}: {
  label: string;
  value?: LineStyle;
  expanded: boolean;
  disabled: boolean;
  toggle(): void;
}) {
  return (
    <button
      type="button"
      className="toolbar-button"
      aria-label={label}
      data-mixed={value === undefined || undefined}
      title={label === 'Line appearance' ? 'Line style' : label}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={toggle}
    >
      {value ? <StylePreview style={value} /> : 'Mixed'}
    </button>
  );
}
export function LineStyleOptions({
  value: current,
  disabled,
  change,
}: {
  value?: LineStyle;
  disabled: boolean;
  change(value: LineStyle): void;
}) {
  return (
    <div className="relationship-options">
      {(['solid', 'striped', 'dotted'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-label={value[0].toUpperCase() + value.slice(1)}
          aria-pressed={current === value}
          disabled={disabled}
          onClick={() => change(value)}
        >
          <StylePreview style={value} />
          <span>{value[0].toUpperCase() + value.slice(1)}</span>
        </button>
      ))}
    </div>
  );
}
