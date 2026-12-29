import { loadedImageLinks } from './image-links';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { HostMessage } from '../../board/protocol/messages';
import {
  imageAssetLimits,
  isImageLink,
  type ImageAssetsState,
} from '../../board/images/assets';
import { ActionsContext } from '../canvas/canvas-actions';

const emptyAssets: ImageAssetsState = {};
export const ImageAssetsContext = createContext<ImageAssetsState>(emptyAssets);
export function ImageAssetsProvider({ children }: { children: ReactNode }) {
  const [assets, setAssets] = useState<ImageAssetsState>(emptyAssets);
  const revision = useRef(-1);
  useEffect(() => {
    const receive = (event: MessageEvent<HostMessage>) => {
      if (
        event.data.type === 'state' &&
        event.data.revision >= revision.current
      ) {
        revision.current = event.data.revision;
        const next = event.data.imageAssets;
        if (next !== undefined)
          setAssets(Object.keys(next).length ? next : emptyAssets);
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  return (
    <ImageAssetsContext.Provider value={assets}>
      {children}
    </ImageAssetsContext.Provider>
  );
}

function localData(src: string | undefined): src is string {
  return (
    !!src &&
    src.length <= Math.ceil(imageAssetLimits.bytes / 3) * 4 + 64 &&
    /^data:image\/(png|jpeg|webp);base64,/.test(src)
  );
}
export async function decodeImportedImage(
  src: string,
): Promise<{ width: number; height: number }> {
  if (!localData(src))
    throw new Error('Only local PNG, JPEG and WebP images can be imported.');
  const image = new Image();
  image.src = src;
  await image.decode();
  return { width: image.naturalWidth, height: image.naturalHeight };
}
export function ImageArtwork({
  reference,
  caption,
}: {
  reference: string;
  caption: string;
}) {
  const assets = useContext(ImageAssetsContext);
  const actions = useContext(ActionsContext);
  const container = useRef<HTMLDivElement>(null);
  const embedded = localData(reference);
  const asset = embedded ? undefined : assets[reference];
  const [failed, setFailed] = useState<string>();
  const [loaded, setLoaded] = useState<string>();
  const remote = isImageLink(reference);
  const ready =
    !remote || loaded === reference || loadedImageLinks.has(reference);
  useEffect(() => {
    if (ready || actions?.preview) return;
    const element = container.current;
    if (!element) return;
    const activate = () => {
      loadedImageLinks.add(reference);
      setLoaded(reference);
    };
    if (typeof IntersectionObserver === 'undefined') {
      activate();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          activate();
        }
      },
      { root: element.closest('.react-flow') },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready, reference, actions?.preview]);
  if (remote && !ready) {
    return (
      <div
        ref={container}
        className="image-artwork"
        data-image-link={reference}
        data-image-alt={caption || 'Linked image'}
      />
    );
  }
  const src =
    remote || embedded
      ? reference
      : localData(asset?.src)
        ? asset.src
        : undefined;
  const activeRemote = remote && src && failed !== src;
  return (
    <div
      className="image-artwork"
      data-image-link={activeRemote ? reference : undefined}
      data-image-alt={activeRemote ? caption || 'Linked image' : undefined}
    >
      {src && failed !== src ? (
        <img
          className="object-image"
          referrerPolicy="no-referrer"
          src={src}
          alt={caption || (remote ? 'Linked image' : 'Imported image')}
          draggable={false}
          onError={() => setFailed(src)}
        />
      ) : (
        <div
          className="image-placeholder"
          role="img"
          aria-label="Image unavailable"
          title={
            remote
              ? 'Unable to load the linked image.'
              : (asset?.error ??
                'Missing or corrupt image asset. Restore the referenced asset to display it.')
          }
        >
          <span aria-hidden="true">▧</span>
          <small>Image unavailable</small>
        </div>
      )}
    </div>
  );
}
