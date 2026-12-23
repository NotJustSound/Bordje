import { artworkBounds } from '../canvas/artwork-bounds';
import { imageAssetLimits } from '../../board/images/assets';
import {
  exportImageLimits,
  type ImageExportOptions,
} from '../../board/images/export';
import { imageLimits, type BoardImagePlan } from '../../board/images/types';

async function inlineRemoteImage(
  url: string,
  width: number,
  height: number,
): Promise<string | undefined> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.referrerPolicy = 'no-referrer';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        image.src = url;
        await image.decode();
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Remote image timed out.')),
          5000,
        );
      }),
    ]);
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return undefined;
    const fit = Math.min(
      1,
      width / image.naturalWidth,
      height / image.naturalHeight,
      imageAssetLimits.side / image.naturalWidth,
      imageAssetLimits.side / image.naturalHeight,
      Math.sqrt(
        imageAssetLimits.pixels / (image.naturalWidth * image.naturalHeight),
      ),
    );
    const targetWidth = Math.max(1, Math.round(image.naturalWidth * fit));
    const targetHeight = Math.max(1, Math.round(image.naturalHeight * fit));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    return canvas.toDataURL('image/png');
  } catch {
    image.src = '';
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Bundled labels can be rendered by an unselected connector on behalf of peers. */
export function includedInImage(element: Element, ids: Set<string>): boolean {
  const id =
    element.getAttribute('data-id') ??
    element.getAttribute('data-connection-id');
  if (id && ids.has(id)) return true;
  const label = element.querySelector('.connection-label[data-label-members]');
  return (
    !!label &&
    label.getAttribute('visibility') !== 'hidden' &&
    (label.getAttribute('data-label-members') ?? '')
      .split(' ')
      .some((member) => ids.has(member))
  );
}

/** Capture the rendered diagram only, without changing the live viewport or board. */
export async function captureBoardImage(
  plan: BoardImagePlan,
  options?: { settings: ImageExportOptions; ids: Set<string> },
  scope: ParentNode = document,
): Promise<string> {
  await document.fonts.ready;
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  let source = scope.querySelector<HTMLElement>('.react-flow__viewport');
  if (!source)
    throw new Error(
      'The canvas is not ready. Wait for it to render, then retry.',
    );
  const viewport = source.getBoundingClientRect();
  const zoom = new DOMMatrix(getComputedStyle(source).transform).a;
  const crop = {
    left: viewport.left + (plan.bounds.x - 32) * zoom,
    top: viewport.top + (plan.bounds.y - 32) * zoom,
    right: viewport.left + (plan.bounds.x + plan.bounds.width + 32) * zoom,
    bottom: viewport.top + (plan.bounds.y + plan.bounds.height + 32) * zoom,
  };
  // Decode inline managed images and CORS-accessible web images intersecting
  // this requested crop before cloning, so capture retains photos and transparency.
  const remoteTargets = new Map<string, { width: number; height: number }>();
  for (const artwork of source.querySelectorAll<HTMLElement>(
    '.image-artwork[data-image-link]',
  )) {
    const url = artwork.dataset.imageLink;
    if (!url) continue;
    if (options) {
      const node = artwork.closest('.react-flow__node');
      if (!node || !includedInImage(node, options.ids)) continue;
    }
    const box = artwork.getBoundingClientRect();
    if (
      box.right < crop.left ||
      box.left > crop.right ||
      box.bottom < crop.top ||
      box.top > crop.bottom
    )
      continue;
    const width = Math.max(1, Math.ceil((box.width / zoom) * plan.scale));
    const height = Math.max(1, Math.ceil((box.height / zoom) * plan.scale));
    const existing = remoteTargets.get(url);
    remoteTargets.set(url, {
      width: Math.max(existing?.width ?? 0, width),
      height: Math.max(existing?.height ?? 0, height),
    });
  }
  const remoteImages = new Map<string, string>();
  await Promise.all([
    ...[
      ...source.querySelectorAll<HTMLImageElement>(
        'img.object-image[src^="data:"]',
      ),
    ]
      .filter((image) => {
        const box = image.getBoundingClientRect();
        return (
          box.right >= crop.left &&
          box.left <= crop.right &&
          box.bottom >= crop.top &&
          box.top <= crop.bottom
        );
      })
      .map((image) => image.decode().catch(() => undefined)),
    ...[...remoteTargets.entries()].map(async ([url, size]) => {
      const inlined = await inlineRemoteImage(url, size.width, size.height);
      if (inlined) remoteImages.set(url, inlined);
    }),
  ]);
  // Compute normal styles on a detached copy attached offscreen: selected/hovered
  // controls and highlights must never become part of a shared picture.
  let staging: HTMLDivElement | undefined;
  if (options) {
    staging = document.createElement('div');
    Object.assign(staging.style, {
      position: 'fixed',
      left: '-100000px',
      top: '0',
      width: `${source.parentElement!.clientWidth}px`,
      height: `${source.parentElement!.clientHeight}px`,
      pointerEvents: 'none',
    });
    const neutral = source.cloneNode(true) as HTMLElement;
    neutral
      .querySelectorAll<HTMLElement>(
        '.react-flow__node, .react-flow__edge, [data-connection-id]',
      )
      .forEach((element) => {
        if (!includedInImage(element, options.ids)) element.remove();
      });
    neutral
      .querySelectorAll(
        '.selected, .connection-hovered, .ai-added, .ai-updated',
      )
      .forEach((element) => {
        element.classList.remove(
          'selected',
          'connection-hovered',
          'ai-added',
          'ai-updated',
        );
      });
    neutral
      .querySelectorAll(
        '.selection-resizer, .connector-controls-layer, .connection-label-origin, .alignment-guides, .connector-alignment-guide, .snap-guide, .drop-preview, .connection-preview',
      )
      .forEach((element) => element.remove());
    staging.append(neutral);
    source.parentElement!.append(staging);
    source = neutral;
  }
  const bodyStyle = getComputedStyle(document.body);
  const placeholderBackground =
    bodyStyle.getPropertyValue('--vscode-editor-background').trim() ||
    '#101820';
  const placeholderForeground =
    bodyStyle.getPropertyValue('--vscode-descriptionForeground').trim() ||
    '#8b949e';
  const unavailablePlaceholder = () => {
    const placeholder = document.createElement('div');
    placeholder.className = 'image-placeholder';
    Object.assign(placeholder.style, {
      boxSizing: 'border-box',
      width: '100%',
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'center',
      gap: '6px',
      background: placeholderBackground,
      border: `1px dashed ${placeholderForeground}`,
      color: placeholderForeground,
      fontFamily: bodyStyle.fontFamily,
      fontSize: '12px',
    });
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '▧';
    const label = document.createElement('small');
    label.textContent = 'Image unavailable';
    placeholder.append(icon, label);
    return placeholder;
  };
  let count = 0;
  const copyElement = (element: Element): Element => {
    if (++count > (options ? 60000 : 15000))
      throw new Error(
        'This crop contains too many rendered elements. Request a smaller crop.',
      );
    // A standalone SVG capture cannot embed external cross-origin URLs directly.
    if (
      element instanceof HTMLImageElement &&
      element.src.startsWith('https:')
    ) {
      return unavailablePlaceholder();
    }
    const copy = element.cloneNode(false) as HTMLElement | SVGElement;
    const computed = getComputedStyle(element);
    for (const property of computed)
      copy.style.setProperty(property, computed.getPropertyValue(property));
    copy.style.setProperty('animation', 'none');
    copy.style.setProperty('transition', 'none');
    if (element instanceof HTMLElement && element.dataset.imageLink) {
      copy.removeAttribute('data-image-link');
      copy.removeAttribute('data-image-alt');
      const inlined = remoteImages.get(element.dataset.imageLink);
      if (inlined) {
        const image = document.createElement('img');
        image.className = 'object-image';
        image.setAttribute('src', inlined);
        image.setAttribute('alt', element.dataset.imageAlt ?? 'Linked image');
        Object.assign(image.style, {
          display: 'block',
          width: '100%',
          height: '100%',
          objectFit: 'contain',
        });
        copy.append(image);
      } else {
        copy.append(unavailablePlaceholder());
      }
      return copy;
    }
    for (const child of element.childNodes) {
      if (child instanceof Element) {
        if (
          child.matches(
            'button, input, textarea, script, .react-flow__handle, .react-flow__resize-control, .react-flow__nodesselection, .react-flow__selection',
          )
        )
          continue;
        if (
          !options &&
          child.matches(
            '.react-flow__node, .react-flow__edge, .connection-label-layer',
          )
        ) {
          const box = artworkBounds(
            child.querySelector('.connection-label') ?? child,
          );
          if (
            box.right < crop.left ||
            box.left > crop.right ||
            box.bottom < crop.top ||
            box.top > crop.bottom
          )
            continue;
        }
        copy.append(copyElement(child));
      } else copy.append(child.cloneNode(true));
    }
    return copy;
  };
  let clone: HTMLElement;
  try {
    clone = copyElement(source) as HTMLElement;
  } finally {
    staging?.remove();
  }
  clone
    .querySelectorAll(
      'button, input, textarea, script, .react-flow__handle, .react-flow__resize-control, .react-flow__nodesselection, .react-flow__selection, .connector-hit-target, .connector-segment-handle, .connection-endpoint-handle',
    )
    .forEach((element) => element.remove());
  clone
    .querySelectorAll<HTMLElement>('.react-flow__node')
    .forEach((element) => {
      element.style.outline = 'none';
      element.style.boxShadow = 'none';
    });
  Object.assign(clone.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    transformOrigin: '0 0',
    transform: `translate(${-plan.bounds.x * plan.scale}px, ${-plan.bounds.y * plan.scale}px) scale(${plan.scale})`,
  });
  const wrapper = document.createElement('div');
  wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  Object.assign(wrapper.style, {
    position: 'relative',
    overflow: 'hidden',
    width: `${plan.width}px`,
    height: `${plan.height}px`,
    background: options
      ? options.settings.background === 'transparent' &&
        options.settings.format === 'png'
        ? 'transparent'
        : options.settings.colour
      : getComputedStyle(document.body)
          .getPropertyValue('--vscode-editor-background')
          .trim() || '#101820',
  });
  wrapper.append(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.width}" height="${plan.height}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(wrapper)}</foreignObject></svg>`;
  if (svg.length > (options ? 32 : 8) * 1024 * 1024)
    throw new Error(
      'The rendered diagram exceeds the capture size limit. Use a smaller board or compact context.',
    );
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas image encoding is unavailable.');
  context.drawImage(image, 0, 0);
  const mime = options?.settings.format === 'jpg' ? 'image/jpeg' : 'image/png';
  const data = canvas.toDataURL(mime, options?.settings.quality).split(',')[1];
  if (
    data.length >
    Math.ceil((options ? exportImageLimits.bytes : imageLimits.bytes) / 3) * 4
  )
    throw new Error(
      'The image exceeds the byte budget. Request a smaller crop.',
    );
  return data;
}
