import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  defaultImageExport,
  type ImageExportOptions,
} from '../../board/images/export';

export function ImageExportDialog({
  selection,
  describe,
  submit,
  close,
}: {
  selection: string[];
  describe(ids: string[], settings: ImageExportOptions): string;
  submit(ids: string[], settings: ImageExportOptions): Promise<void>;
  close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState(defaultImageExport);
  const [area, setArea] = useState<'selection' | 'board'>('selection');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const ids = area === 'selection' ? selection : [];
  // Opening the dialog restores offscreen paths and labels in this commit.
  // Read their bounds only after React has attached the artwork.
  const [dimensions, setDimensions] = useState('');
  useLayoutEffect(() => {
    try {
      setDimensions(describe(area === 'selection' ? selection : [], settings));
    } catch (error) {
      setDimensions(error instanceof Error ? error.message : String(error));
    }
  }, [describe, selection, area, settings]);
  const update = (changes: Partial<ImageExportOptions>) =>
    setSettings((current) => ({ ...current, ...changes }));
  return (
    <dialog
      ref={dialog}
      className="image-export-dialog"
      role="dialog"
      aria-labelledby="image-export-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError(undefined);
          void submit(ids, settings)
            .then(close)
            .catch((error: unknown) => {
              setError(error instanceof Error ? error.message : String(error));
              setBusy(false);
            });
        }}
      >
        <header>
          <h2 id="image-export-title">Export</h2>
          <button
            type="button"
            aria-label="Close export"
            disabled={busy}
            onClick={close}
          >
            ×
          </button>
        </header>
        <fieldset disabled={busy}>
          <label>
            File type
            <select
              value={settings.format}
              onChange={(event) =>
                update({
                  format: event.target.value as 'png' | 'jpg',
                  ...(event.target.value === 'jpg'
                    ? { background: 'solid' as const }
                    : {}),
                })
              }
            >
              <option value="png">PNG</option>
              <option value="jpg">JPG</option>
            </select>
          </label>
          <label>
            Background
            <select
              value={settings.background}
              onChange={(event) =>
                update({
                  background: event.target.value as 'transparent' | 'solid',
                })
              }
            >
              <option value="transparent" disabled={settings.format === 'jpg'}>
                Transparent
              </option>
              <option value="solid">Solid</option>
            </select>
          </label>
          {settings.background === 'solid' && (
            <label>
              Background colour
              <input
                type="color"
                value={settings.colour}
                onChange={(event) => update({ colour: event.target.value })}
              />
            </label>
          )}
          <label>
            Export area
            <select
              value={area}
              onChange={(event) =>
                setArea(event.target.value as 'selection' | 'board')
              }
            >
              <option value="selection">Selection only</option>
              <option value="board">Entire board</option>
            </select>
          </label>
          <label>
            Resolution
            <select
              value={settings.scale}
              onChange={(event) =>
                update({ scale: Number(event.target.value) as 1 | 2 | 3 })
              }
            >
              <option value="1">Standard (1×)</option>
              <option value="2">High (2×)</option>
              <option value="3">Very high (3×)</option>
            </select>
          </label>
          {settings.format === 'jpg' && (
            <label>
              JPG quality
              <select
                value={settings.quality}
                onChange={(event) =>
                  update({ quality: Number(event.target.value) })
                }
              >
                <option value="0.75">Small file (75%)</option>
                <option value="0.9">High (90%)</option>
                <option value="1">Maximum (100%)</option>
              </select>
            </label>
          )}
          <p className="image-export-dimensions" aria-live="polite">
            {dimensions}
          </p>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="submit" className="button-primary" disabled={busy}>
            {busy ? 'Exporting…' : 'Export'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
