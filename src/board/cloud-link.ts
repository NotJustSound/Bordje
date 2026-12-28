export const cloudLinkExtension = '.bordje.url';
export const defaultCloudOrigin = 'https://bordje.dev';
const allowedOrigins = new Set([defaultCloudOrigin, 'http://127.0.0.1:8787']);
const boardIdPattern = /^[\w-]{1,128}$/;

export function isCloudLinkFilename(name: string): boolean {
  return name.toLowerCase().endsWith(cloudLinkExtension);
}

export function formatCloudLink(
  boardId: string,
  origin = defaultCloudOrigin,
): string {
  if (!boardIdPattern.test(boardId))
    throw new Error('Invalid cloud board identifier.');
  if (!allowedOrigins.has(origin))
    throw new Error(`Unsupported cloud origin: ${origin}.`);
  return `${origin}/?board=${encodeURIComponent(boardId)}\n`;
}

export function parseCloudLink(
  text: string,
  allowedOrigin = defaultCloudOrigin,
): { boardId: string; url: string } {
  const cleaned = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length !== 1)
    throw new Error('Cloud link files must contain a single board URL.');
  let url: URL;
  try {
    url = new URL(lines[0]);
  } catch (error) {
    throw new Error('Cloud link file does not contain a valid URL.', {
      cause: error,
    });
  }
  if (url.origin !== allowedOrigin)
    throw new Error(`Cloud link must target ${allowedOrigin}.`);
  if (url.pathname !== '/')
    throw new Error('Cloud link must point to the root board URL.');
  if (url.hash || url.username || url.password)
    throw new Error(
      'Cloud link files cannot contain URL fragments or credentials.',
    );
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== 'board')
    throw new Error('Cloud link must contain only a board query parameter.');
  const boardId = url.searchParams.get('board') ?? '';
  if (!boardIdPattern.test(boardId))
    throw new Error('Invalid cloud board identifier.');
  return {
    boardId,
    url: formatCloudLink(boardId, allowedOrigin).trim(),
  };
}

export function parseCloudUri(
  uriPath: string,
  query = '',
  fragment = '',
): string | undefined {
  if (query || fragment) return undefined;
  const match = /^\/board\/([\w-]{1,128})$/.exec(uriPath);
  return match?.[1];
}

export function boardLinkBasename(name: string): string {
  const sanitized = [...name]
    .filter((char) => char.charCodeAt(0) >= 32 && char !== '\u007f')
    .join('')
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
    .trim();
  return `${sanitized || 'Untitled'}${cloudLinkExtension}`;
}
