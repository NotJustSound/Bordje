import { isImageLink } from '../../board/images/assets';

// Keep permission in this view only. Opening a board must not contact third parties.
export const allowedImageLinks = new Set<string>();

export function pastedImageLink(data: DataTransfer): string | undefined {
  const html = data.getData('text/html');
  if (html && html.length <= 1024 * 1024) {
    // Template contents are inert. Never insert clipboard markup in the document.
    const template = document.createElement('template');
    template.innerHTML = html;
    const images = template.content.querySelectorAll('img');
    if (images.length === 1) {
      const src = images[0].getAttribute('src')?.trim();
      if (isImageLink(src)) return src;
    }
  }
  for (const format of ['text/uri-list', 'text/plain']) {
    const url = data.getData(format).trim();
    if (isImageLink(url)) return url;
  }
  return undefined;
}
