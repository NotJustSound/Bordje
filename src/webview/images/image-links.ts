import { isImageLink } from '../../board/images/assets';

// Remember remote image URLs that have entered the viewport in this view.
export const loadedImageLinks = new Set<string>();

export interface PastedImageLink {
  url: string;
  fallback?: { width: number; height: number };
}

function parseHtmlDimension(value: string | null): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000
    ? parsed
    : undefined;
}

export function pastedImageLinkDetails(
  data: DataTransfer,
): PastedImageLink | undefined {
  const html = data.getData('text/html');
  if (html && html.length <= 1024 * 1024) {
    // Template contents are inert. Never insert clipboard markup in the document.
    const template = document.createElement('template');
    template.innerHTML = html;
    const images = template.content.querySelectorAll('img');
    if (images.length === 1) {
      const element = images[0];
      const src = element.getAttribute('src')?.trim();
      if (isImageLink(src)) {
        const width = parseHtmlDimension(element.getAttribute('width'));
        const height = parseHtmlDimension(element.getAttribute('height'));
        return width && height
          ? { url: src, fallback: { width, height } }
          : { url: src };
      }
    }
  }
  for (const format of ['text/uri-list', 'text/plain']) {
    const url = data.getData(format).trim();
    if (isImageLink(url)) return { url };
  }
  return undefined;
}

export function pastedImageLink(data: DataTransfer): string | undefined {
  return pastedImageLinkDetails(data)?.url;
}

export function probeImageLinkDimensions(
  url: string,
  timeoutMs = 3000,
): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (size: { width: number; height: number } | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      if (!size) image.src = '';
      resolve(size);
    };
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    image.referrerPolicy = 'no-referrer';
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      finish(width > 0 && height > 0 ? { width, height } : undefined);
    };
    image.onerror = () => finish(undefined);
    image.src = url;
  });
}
