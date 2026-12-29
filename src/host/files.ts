import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { invariant, isRelativePath } from '../board/model';

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}
export function hasFileErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

/** Local filesystem boundary; validates paths before accessing files. */
export class WorkspaceFiles {
  private rootRealpath?: Promise<string>;
  constructor(readonly root: string) {}

  invalidate(): void {
    this.rootRealpath = undefined;
  }

  private realRoot(): Promise<string> {
    if (!this.rootRealpath) {
      const pending = fs.realpath(this.root);
      this.rootRealpath = pending;
      pending.catch(() => {
        if (this.rootRealpath === pending) this.rootRealpath = undefined;
      });
    }
    return this.rootRealpath;
  }

  relative(absolute: string): string {
    invariant(
      this.root,
      'Open a single local workspace folder to use file links.',
    );
    invariant(
      inside(this.root, absolute),
      'Choose a file inside this board’s workspace folder.',
    );
    const relative = path
      .relative(this.root, absolute)
      .split(path.sep)
      .join('/');
    invariant(
      isRelativePath(relative),
      'Choose a file, not the workspace folder.',
    );
    return relative;
  }

  async resolve(relative: string): Promise<string> {
    invariant(
      isRelativePath(relative),
      'Use a normalized workspace-relative path, such as src/main.ts.',
    );
    invariant(
      this.root,
      'Open a single local workspace folder to use workspace files.',
    );
    const root = await this.realRoot();
    const target = path.resolve(this.root, relative);
    invariant(inside(this.root, target), 'Path is outside the workspace.');
    // Check the nearest existing ancestor, including the target if it exists.
    let ancestor = target;
    for (;;) {
      try {
        const real = await fs.realpath(ancestor);
        invariant(
          inside(root, real),
          'Symlinks cannot point outside the workspace.',
        );
        break;
      } catch (error) {
        if (!hasFileErrorCode(error, 'ENOENT')) throw error;
        // A dangling symlink must not be treated as a missing ordinary path.
        try {
          const stat = await fs.lstat(ancestor);
          invariant(
            !stat.isSymbolicLink(),
            'Dangling symlinks cannot be used.',
          );
        } catch (statError) {
          if (!hasFileErrorCode(statError, 'ENOENT')) throw statError;
        }
        const parent = path.dirname(ancestor);
        invariant(parent !== ancestor, 'Cannot resolve workspace path.');
        ancestor = parent;
      }
    }
    return target;
  }

  async requireFile(relative: string): Promise<string> {
    const target = await this.resolve(relative);
    invariant(
      (await fs.stat(target)).isFile(),
      'The selected path is not a regular file.',
    );
    return target;
  }

  async create(
    relative: string,
    contents: string | Uint8Array = '',
  ): Promise<void> {
    const target = await this.resolve(relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await this.resolve(relative);
    const handle = await fs.open(target, 'wx');
    try {
      await handle.writeFile(
        contents,
        typeof contents === 'string' ? 'utf8' : undefined,
      );
    } finally {
      await handle.close();
    }
  }

  async missing(relative: string): Promise<boolean> {
    try {
      await this.requireFile(relative);
      return false;
    } catch {
      return true;
    }
  }
}
