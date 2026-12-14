import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';
import * as vscode from 'vscode';

export class CodexSetupError extends Error {
  constructor(
    message: string,
    readonly details: string,
    readonly executable?: string,
  ) {
    super(message);
    this.name = 'CodexSetupError';
  }
}

export interface CodexRunner {
  (args: string[]): Promise<string>;
  executable?: string;
}

/** The Codex IDE's native binary does not have to be installed on PATH. */
export function codexExecutables(
  extensionPath?: string,
  configured?: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string[] {
  const system = { linux: 'linux', darwin: 'macos', win32: 'windows' }[
    platform as 'linux' | 'darwin' | 'win32'
  ];
  const architecture = { x64: 'x86_64', arm64: 'aarch64' }[
    arch as 'x64' | 'arm64'
  ];
  const bundled =
    extensionPath && system && architecture
      ? path.join(
          extensionPath,
          'bin',
          `${system}-${architecture}`,
          platform === 'win32' ? 'codex.exe' : 'codex',
        )
      : undefined;
  return [
    ...new Set(
      [configured?.trim(), bundled, 'codex'].filter(
        (value): value is string => !!value,
      ),
    ),
  ];
}

type ExecuteCodex = (
  executable: string,
  args: string[],
  root: string,
) => Promise<string>;
const executeCodex: ExecuteCodex = async (executable, args, root) => {
  const { stdout } = await promisify(execFile)(executable, args, {
    cwd: root,
    timeout: 10000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
};

/** Keep diagnostics bounded, with no environment dump, server JSON or credential values. */
function diagnosticText(value: string): string {
  return stripVTControlCharacters(value)
    .replace(
      /((?:api[_-]?key|[\w-]*token|password|[\w-]*secret|authorization)["']?\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
      '$1[redacted]',
    )
    .slice(0, 4000)
    .trim();
}

export function codexCommandFailure(
  error: unknown,
  executable: string,
  args: string[],
): CodexSetupError {
  const failure = error as {
    code?: unknown;
    signal?: unknown;
    killed?: boolean;
    stderr?: unknown;
  } | null;
  const code = failure?.code;
  const stderr =
    typeof failure?.stderr === 'string' ? diagnosticText(failure.stderr) : '';
  let reason: string;
  if (code === 'ENOENT') {
    reason =
      'Codex CLI was not found. Install or enable the Codex extension, or use the copied TOML.';
  } else if (
    code === 'EACCES' ||
    code === 'EPERM' ||
    /permission denied|access is denied|read-only file system/i.test(stderr)
  ) {
    reason =
      'Codex could not access its executable or configuration. Check the file permissions, then retry.';
  } else if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    reason =
      'Codex setup returned too much output to verify. Run the copied command in a terminal or use the copied TOML.';
  } else if (failure?.killed || code === 'ETIMEDOUT') {
    reason =
      'Codex setup timed out after 10 seconds. Retry setup or run the copied command in a terminal.';
  } else if (code === 'ENOEXEC' || code === 'EINVAL') {
    reason =
      'Codex could not start on this platform. Update Codex or use the copied TOML.';
  } else if (/toml|parse.*config|load.*config|invalid.*config/i.test(stderr)) {
    reason =
      'Codex rejected its configuration. Fix the config.toml error shown in Show details, then retry.';
  } else if (
    /unexpected argument|unrecognized subcommand|unknown.*(?:command|option)/i.test(
      stderr,
    )
  ) {
    reason =
      'This Codex CLI does not support the setup commands. Update Codex or use the copied TOML.';
  } else {
    reason = `Codex failed during ${args[1] === 'get' ? 'verification' : 'registration'}${typeof code === 'number' ? ` (exit ${code})` : ''}. Choose Show details for the error and recovery instructions.`;
  }
  return new CodexSetupError(
    reason,
    [
      `Command: ${executable} ${args.slice(0, 3).join(' ')}`,
      `Exit/error code: ${String(code ?? 'unknown')}; signal: ${String(failure?.signal ?? 'none')}`,
      stderr || 'No diagnostic output was returned.',
    ].join('\n'),
    executable,
  );
}

export function createCodexRunner(
  root: string,
  candidates = codexExecutables(
    vscode.extensions.getExtension('openai.chatgpt')?.extensionPath,
    vscode.workspace.getConfiguration('chatgpt').get<string>('cliExecutable'),
  ),
  execute: ExecuteCodex = executeCodex,
): CodexRunner {
  const run: CodexRunner = async (args) => {
    const attempts: string[] = [];
    const choices = run.executable ? [run.executable] : candidates;
    for (const [index, executable] of choices.entries()) {
      try {
        const output = await execute(executable, args, root);
        run.executable = executable;
        return output;
      } catch (error) {
        const failure = codexCommandFailure(error, executable, args);
        attempts.push(failure.details);
        const code = (error as NodeJS.ErrnoException | null)?.code;
        // Only retry discovery failures; configuration errors need a concrete fix.
        if (
          index + 1 < choices.length &&
          ['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'EINVAL'].includes(
            code ?? '',
          )
        )
          continue;
        throw new CodexSetupError(
          failure.message,
          attempts.join('\n\n'),
          executable,
        );
      }
    }
    throw new CodexSetupError(
      'Codex CLI was not found. Use the copied TOML.',
      'No Codex executables were available.',
    );
  };
  return run;
}
