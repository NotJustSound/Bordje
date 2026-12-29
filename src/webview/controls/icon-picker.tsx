import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { isIconText } from '../../board/model';

const aliases: Record<string, string[]> = {
  'oil drum': ['database', 'data store', 'storage', 'sql'],
  'file cabinet': ['database', 'data store', 'archive', 'storage'],
  gear: ['configuration', 'settings', 'process'],
  'desktop computer': ['server', 'computer', 'host'],
  'electric plug': ['integration', 'connector', 'adapter'],
  'incoming envelope': ['message queue', 'input', 'inbox'],
  'outbox tray': ['output', 'export', 'publish'],
  'locked with key': ['authentication', 'authorization', 'security'],
  'left-right arrow': ['bidirectional', 'sync'],
  'globe with meridians': ['network', 'internet', 'web', 'api'],
};

const normalize = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[\s_-]+/g, ' ');

function typoMatch(query: string, word: string) {
  if (query.length < 4 || Math.abs(query.length - word.length) > 1)
    return false;
  const mismatch = [...query].findIndex(
    (character, i) => character !== word[i],
  );
  if (mismatch < 0) return true;
  const a = query.slice(mismatch);
  const b = word.slice(mismatch);
  return (
    a.slice(1) === b.slice(1) ||
    a.slice(1) === b ||
    b.slice(1) === a ||
    (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2))
  );
}

type EmojiData = typeof import('emojibase-data/en/data.json').default;

function searchIcons(
  emojis: EmojiData,
  input: string,
): { emoji: string; label: string }[] {
  const query = normalize(input);
  if (!query) return [];
  return emojis
    .flatMap(({ emoji, label, tags, order }) => {
      if (order === undefined) return [];
      const name = normalize(label);
      const keywords = [...(aliases[label] ?? []), ...(tags ?? [])].map(
        normalize,
      );
      const words = [name, ...keywords].flatMap((word) => word.split(' '));
      const score =
        emoji === query || name === query
          ? 0
          : aliases[label]?.includes(query)
            ? 1
            : keywords.includes(query)
              ? 2
              : name.startsWith(query)
                ? 3
                : words.some((word) => word.startsWith(query))
                  ? 4
                  : query
                        .split(' ')
                        .every((token) =>
                          words.some((word) => word.startsWith(token)),
                        )
                    ? 5
                    : words.some((word) => typoMatch(query, word))
                      ? 6
                      : undefined;
      return score === undefined ? [] : [{ emoji, label, score, order }];
    })
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, 6);
}

const recentKey = 'bordje.recentIcons';
const defaultIcons = ['🛢️', '📄', '⚙️', '☁️', '🔒️', '🔑', '📊', '📈'];
let recentIcons: string[] = [];

function loadRecent() {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(recentKey) ?? 'null',
    );
    if (Array.isArray(stored))
      recentIcons = stored.filter(isIconText).slice(0, 8);
  } catch {
    // Keep session history when the webview cannot use storage.
  }
  return recentIcons;
}

export function IconGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01" strokeLinecap="round" />
    </svg>
  );
}

export function IconPicker({
  value,
  disabled,
  change,
  varied = false,
  onDone,
}: {
  value: string;
  disabled: boolean;
  change(value: string): void;
  varied?: boolean;
  onDone?: () => void;
}) {
  const [icon, setIcon] = useState(value);
  const [emojis, setEmojis] = useState<EmojiData>();
  const [recent, setRecent] = useState(loadRecent);
  const searchId = useId();
  const search = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => setIcon(value), [value]);
  useEffect(() => search.current?.focus(), []);
  useEffect(() => {
    // The local bundle initializes the emoji dataset when the picker is opened.
    let open = true;
    void import('emojibase-data/en/data.json').then(({ default: data }) => {
      if (open) setEmojis(data);
    });
    return () => {
      open = false;
    };
  }, []);
  const trimmedQuery = icon.trim();
  const isIconValue =
    /^(?:\p{Symbol}|\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3)+$/u.test(
      trimmedQuery,
    ) || emojis?.some(({ emoji }) => emoji === trimmedQuery);
  const searching = !!trimmedQuery && !isIconValue;
  const matches = useMemo(
    () =>
      searching
        ? emojis
          ? searchIcons(emojis, trimmedQuery)
          : []
        : (recent.length ? recent : defaultIcons).slice(0, 8).map((emoji) => ({
            emoji,
            label: emoji,
          })),
    [emojis, recent, searching, trimmedQuery],
  );
  const apply = (value: string) => {
    const next = value.trim();
    if (!isIconText(next)) return;
    setIcon(next);
    if (next) {
      recentIcons = [
        next,
        ...recentIcons.filter((item) => item !== next),
      ].slice(0, 8);
      setRecent(recentIcons);
      try {
        localStorage.setItem(recentKey, JSON.stringify(recentIcons));
      } catch {
        // The current session still has the recent icons.
      }
    }
    change(next);
  };
  return (
    <div className="icon-picker">
      <div className="icon-picker-field">
        <label htmlFor={searchId}>Icon</label>
        <span className="icon-picker-input-wrap">
          <input
            id={searchId}
            ref={search}
            value={icon}
            placeholder={varied ? 'Mixed' : undefined}
            maxLength={32}
            disabled={disabled}
            onChange={(event) => setIcon(event.target.value)}
            onBlur={() => {
              if (!searching && !cancelled.current && icon.trim() !== value) {
                apply(icon);
              }
              cancelled.current = false;
            }}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                searching &&
                matches.length &&
                !disabled
              ) {
                apply(matches[0].emoji);
                onDone?.();
              } else if (event.key === 'Enter') {
                event.currentTarget.blur();
                onDone?.();
              }
              if (event.key === 'Escape') {
                cancelled.current = true;
                setIcon(value);
                onDone?.();
              }
            }}
          />
          <button
            className="icon-picker-field-action"
            type="button"
            disabled={disabled || !icon}
            aria-label="Clear icon or search"
            title={icon ? 'Clear icon or search' : undefined}
            tabIndex={icon ? 0 : -1}
            aria-hidden={!icon}
            onMouseDown={icon ? (event) => event.preventDefault() : undefined}
            onClick={() => {
              setIcon('');
              change('');
            }}
          >
            {icon ? (
              '×'
            ) : (
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="6.5" cy="6.5" r="4.5" />
                <path d="m10 10 4 4" />
              </svg>
            )}
          </button>
        </span>
      </div>
      <div
        className="icon-picker-results"
        aria-label={trimmedQuery ? 'Matching icons' : 'Recent icons'}
      >
        {matches.map(({ emoji, label }) => (
          <button
            key={emoji}
            type="button"
            disabled={disabled}
            title={label}
            aria-label={label}
            onClick={() => apply(emoji)}
          >
            {emoji}
          </button>
        ))}
        {!matches.length && (
          <span role="status">
            {trimmedQuery
              ? emojis
                ? 'No matching icons'
                : 'Loading icons'
              : 'No icons'}
          </span>
        )}
      </div>
    </div>
  );
}
