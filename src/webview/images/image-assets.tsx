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
  type ImageAssetsState,
} from '../../board/images/assets';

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
        setAssets(next && Object.keys(next).length ? next : emptyAssets);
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
  const asset = assets[reference];
  const [failed, setFailed] = useState<string>();
  const src = localData(asset?.src) ? asset.src : undefined;
  return (
    <div className="image-artwork">
      {src && failed !== src ? (
        <img
          className="object-image"
          src={src}
          alt={caption || 'Imported image'}
          draggable={false}
          onError={() => setFailed(src)}
        />
      ) : (
        <div
          className="image-placeholder"
          role="img"
          aria-label="Image unavailable"
          title={
            asset?.error ??
            'Missing or corrupt image asset. Restore the referenced asset to display it.'
          }
        >
          <span aria-hidden="true">▧</span>
          <small>Image unavailable</small>
        </div>
      )}
    </div>
  );
}
