import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  allObjects,
  applyOperation,
  defaultVisual,
  invariant,
  type Board,
  type Position,
} from '../../board/model';
import {
  imageAssetsDirectory,
  initialImageFrame,
  imageAssetLimits,
  isImageAssetPath,
  type ImageAssetsState,
} from '../../board/images/assets';
import type { ClientMessage, HostMessage } from '../../board/protocol/messages';
import {
  inspectImage,
  requireDecodedImage,
  type ImageInfo,
} from './image-codec';
import { WorkspaceFiles } from '../files';
import { BoardDocument } from '../document';

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
/** A bounded read remains bounded if a source grows after stat. */
export async function readImageFile(
  source: string,
  maximumBytes = imageAssetLimits.bytes,
): Promise<{ bytes: Buffer; info: ImageInfo }> {
  const sourceStat = await fs.lstat(source);
  invariant(
    !sourceStat.isSymbolicLink(),
    'Image files cannot be symbolic links.',
  );
  invariant(sourceStat.isFile(), 'Choose a regular image file.');
  const handle = await fs.open(
    source,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    invariant(
      stat.isFile() && stat.size > 0 && stat.size <= imageAssetLimits.bytes,
      'Choose a regular image no larger than 8 MiB.',
    );
    invariant(
      stat.size <= maximumBytes,
      'Image preview read budget reached. Use smaller assets to display this image.',
    );
    const buffer = Buffer.alloc(stat.size);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        length,
        buffer.length - length,
        length,
      );
      length += bytesRead;
      if (!bytesRead) break;
    }
    invariant(
      length === stat.size && (await handle.stat()).size === stat.size,
      'The image changed while it was being read. Try again.',
    );
    const bytes = buffer;
    return { bytes, info: inspectImage(bytes) };
  } finally {
    await handle.close();
  }
}
export async function imageAssetPath(
  files: WorkspaceFiles,
  relative: string,
): Promise<string> {
  invariant(
    isImageAssetPath(relative),
    'Use a managed workspace image asset reference.',
  );
  const target = await files.resolve(relative);
  let current = files.root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    try {
      invariant(
        !(await fs.lstat(current)).isSymbolicLink(),
        'Image asset paths cannot contain symbolic links.',
      );
    } catch (error) {
      if (
        !error ||
        typeof error !== 'object' ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
    }
  }
  return target;
}
interface CachedImageAsset {
  statKey: string;
  contentHash: string;
  bytesLength: number;
  pixels: number;
  src: string;
}

const maxCachedImageAssets = 128;

/** Stat-verified cache of validated managed image data URLs. */
export class ImageAssetCache {
  private readonly entries = new Map<string, CachedImageAsset>();
  readonly stats = { reads: 0, hits: 0 };

  get(key: string, statKey: string): CachedImageAsset | undefined {
    const entry = this.entries.get(key);
    if (!entry || entry.statKey !== statKey) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.stats.hits++;
    return entry;
  }

  set(key: string, entry: CachedImageAsset): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > maxCachedImageAssets) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  invalidate(prefix?: string): void {
    if (!prefix) {
      this.entries.clear();
      return;
    }
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }
}

export async function imageAssetsWithSignature(
  files: WorkspaceFiles,
  board: Board,
  readImage: typeof readImageFile = readImageFile,
  cache?: ImageAssetCache,
): Promise<{ state: ImageAssetsState; signature: string }> {
  const result: ImageAssetsState = {};
  const signatureParts: string[] = [];
  let bytes = 0,
    pixels = 0;
  let readBudget = imageAssetLimits.publishedBytes;
  for (const relative of new Set(
    allObjects(board).flatMap((node) =>
      isImageAssetPath(node.image) ? [node.image] : [],
    ),
  )) {
    const cacheKey = `${files.root}\0${relative}`;
    try {
      invariant(
        pixels < imageAssetLimits.publishedPixels,
        'Image preview pixel budget reached. Use smaller assets to display this image.',
      );
      const target = await imageAssetPath(files, relative);
      const stat = await fs.stat(target);
      invariant(
        stat.isFile() && stat.size > 0 && stat.size <= imageAssetLimits.bytes,
        'Choose a regular image no larger than 8 MiB.',
      );
      invariant(
        stat.size <= readBudget,
        'Image preview read budget reached. Use smaller assets to display this image.',
      );
      readBudget -= stat.size; // Reserve work even if decoding/CRC validation fails.
      const statKey = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      const cached = cache?.get(cacheKey, statKey);
      if (cached) {
        invariant(
          bytes + cached.bytesLength <= imageAssetLimits.publishedBytes &&
            pixels + cached.pixels <= imageAssetLimits.publishedPixels,
          'Image preview budget reached. Remove images or use smaller assets to display this image.',
        );
        bytes += cached.bytesLength;
        pixels += cached.pixels;
        result[relative] = { src: cached.src };
        signatureParts.push(`${relative}=${cached.contentHash}`);
      } else {
        if (cache) cache.stats.reads++;
        const image = await readImage(target, stat.size);
        const imagePixels = image.info.width * image.info.height;
        invariant(
          bytes + image.bytes.length <= imageAssetLimits.publishedBytes &&
            pixels + imagePixels <= imageAssetLimits.publishedPixels,
          'Image preview budget reached. Remove images or use smaller assets to display this image.',
        );
        bytes += image.bytes.length;
        pixels += imagePixels;
        const src = `data:${image.info.mime};base64,${image.bytes.toString('base64')}`;
        const contentHash = createHash('sha256')
          .update(image.bytes)
          .digest('hex');
        cache?.set(cacheKey, {
          statKey,
          contentHash,
          bytesLength: image.bytes.length,
          pixels: imagePixels,
          src,
        });
        result[relative] = { src };
        signatureParts.push(`${relative}=${contentHash}`);
      }
    } catch (error) {
      cache?.delete(cacheKey);
      const message = `Image unavailable: ${errorText(error)}`;
      result[relative] = { error: message };
      signatureParts.push(`${relative}!${message}`);
    }
  }
  return { state: result, signature: signatureParts.join('\n') };
}

export async function imageAssetsState(
  files: WorkspaceFiles,
  board: Board,
  readImage: typeof readImageFile = readImageFile,
  cache?: ImageAssetCache,
): Promise<ImageAssetsState> {
  return (await imageAssetsWithSignature(files, board, readImage, cache)).state;
}
/** Called only after a revision-bound full codec decode. Assets are immutable;
 * native Undo/Redo and ordinary canvas operations only change board references. */
export async function addImageAsset(
  document: BoardDocument,
  files: WorkspaceFiles,
  revision: number,
  image: { bytes: Buffer; info: ImageInfo },
  position: Position,
  width: number,
  height: number,
  requireLive: () => void = () => {},
): Promise<string> {
  document.requireRevision(revision);
  const actual = inspectImage(image.bytes);
  invariant(
    JSON.stringify(actual) === JSON.stringify(image.info),
    'Image metadata changed.',
  );
  requireDecodedImage(actual, width, height);
  const relative = `${imageAssetsDirectory}/${randomUUID()}.${actual.extension}`;
  await imageAssetPath(files, relative);
  document.requireRevision(revision);
  requireLive();
  await files.create(relative, image.bytes);
  const id = randomUUID();
  try {
    requireLive();
    const next = applyOperation(document.read(), {
      type: 'addObject',
      node: { id, text: '', image: relative },
      visual: {
        ...defaultVisual(position, 'rectangle'),
        ...initialImageFrame(width, height, position),
        widthMode: 'fixed',
        heightMode: 'fixed',
      },
    });
    await document.replace(revision, next, async () => {
      requireLive();
      await imageAssetPath(files, relative);
      requireLive();
    });
  } catch (error) {
    throw new Error(
      `Image copied to ${relative}, but could not be attached: ${errorText(error)}. The asset was retained.`,
      { cause: error },
    );
  }
  return id;
}

type Decoded = Extract<ClientMessage, { type: 'imageDecoded' }>;
interface Pending {
  token: string;
  cancelled?: boolean;
  document: BoardDocument;
  files: WorkspaceFiles;
  revision: number;
  position: Position;
  image?: { bytes: Buffer; info: ImageInfo };
  timer?: ReturnType<typeof setTimeout>;
  done: (error?: string, focusId?: string) => Promise<void>;
}
export class ImageImports implements vscode.Disposable {
  private readonly pending = new Map<vscode.WebviewPanel, Pending>();
  private readonly inflight = new Map<vscode.WebviewPanel, Set<Pending>>();
  constructor(
    private readonly choose: () => Promise<string | undefined> = async () => {
      const selected = await vscode.window.showOpenDialog({
        title: 'Import image',
        canSelectMany: false,
        canSelectFiles: true,
        canSelectFolders: false,
        filters: { Images: ['png', 'jpg', 'jpeg', 'webp'] },
      });
      if (!selected?.length) return;
      invariant(selected[0].scheme === 'file', 'Choose a local image file.');
      return selected[0].fsPath;
    },
  ) {}
  disposePanel(panel: vscode.WebviewPanel): void {
    const pending = this.pending.get(panel);
    if (pending) pending.cancelled = true;
    if (pending?.timer) clearTimeout(pending.timer);
    this.pending.delete(panel);
    for (const request of this.inflight.get(panel) ?? [])
      request.cancelled = true;
    this.inflight.delete(panel);
  }
  dispose(): void {
    for (const panel of new Set([
      ...this.pending.keys(),
      ...this.inflight.keys(),
    ]))
      this.disposePanel(panel);
  }
  async begin(
    panel: vscode.WebviewPanel,
    document: BoardDocument,
    files: WorkspaceFiles,
    revision: number,
    position: Position,
    send: (message: HostMessage) => void,
    done: Pending['done'],
    clipboardBytes?: Uint8Array,
  ): Promise<void> {
    if (this.pending.has(panel)) {
      await done('An image import is already pending.');
      return;
    }
    const pending: Pending = {
      token: randomUUID(),
      document,
      files,
      revision,
      position,
      done,
    };
    this.pending.set(panel, pending);
    try {
      document.requireRevision(revision);
      if (clipboardBytes) {
        const bytes = Buffer.from(clipboardBytes);
        pending.image = { bytes, info: inspectImage(bytes) };
      } else {
        const source = await this.choose();
        if (this.pending.get(panel) !== pending) return;
        if (!source) {
          this.disposePanel(panel);
          await done();
          return;
        }
        pending.image = await readImageFile(source);
      }
      if (this.pending.get(panel) !== pending) return;
      document.requireRevision(revision);
      pending.timer = setTimeout(() => {
        if (this.pending.get(panel) !== pending) return;
        this.disposePanel(panel);
        void done('Image decoding timed out. Try importing again.').catch(
          () => undefined,
        );
      }, 30000);
      send({
        type: 'decodeImage',
        token: pending.token,
        revision,
        src: `data:${pending.image.info.mime};base64,${pending.image.bytes.toString('base64')}`,
      });
    } catch (error) {
      if (this.pending.get(panel) !== pending) return;
      this.disposePanel(panel);
      await done(errorText(error));
    }
  }
  async finish(panel: vscode.WebviewPanel, message: Decoded): Promise<void> {
    const pending = this.pending.get(panel);
    if (!pending?.image || pending.token !== message.token) return;
    if (pending.timer) clearTimeout(pending.timer);
    this.pending.delete(panel); // Consume once, before entering the document queue.
    const active = this.inflight.get(panel) ?? new Set<Pending>();
    active.add(pending);
    this.inflight.set(panel, active);
    const requireLive = () =>
      invariant(
        !pending.cancelled,
        'Image import was cancelled because its canvas closed.',
      );
    let error: string | undefined, focusId: string | undefined;
    try {
      invariant(!message.error, message.error ?? 'Image decoding failed.');
      invariant(
        message.width !== undefined && message.height !== undefined,
        'Image decoding failed.',
      );
      requireDecodedImage(pending.image.info, message.width, message.height);
      await pending.document.run(async () => {
        focusId = await addImageAsset(
          pending.document,
          pending.files,
          pending.revision,
          pending.image!,
          pending.position,
          message.width!,
          message.height!,
          requireLive,
        );
      });
    } catch (cause) {
      error = errorText(cause);
    }
    active.delete(pending);
    if (!active.size) this.inflight.delete(panel);
    await pending.done(error, focusId);
  }
}
