import { ZodError } from 'zod';

/** Transport-neutral failures contain enough context to repair one rejected batch. */
export class AiToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly recovery: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AiToolError';
  }
}

export function toolFailure(error: unknown) {
  if (error instanceof AiToolError)
    return {
      code: error.code,
      message: error.message,
      recovery: error.recovery,
      ...(error.details ? { details: error.details } : {}),
    };
  if (error instanceof ZodError)
    return {
      code: 'invalid_arguments',
      message: 'Correct the listed arguments and retry the request.',
      issues: error.issues.slice(0, 8).map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message.slice(0, 240),
      })),
      ...(error.issues.length > 8
        ? { omittedIssues: error.issues.length - 8 }
        : {}),
    };
  return {
    code: 'request_failed',
    message: error instanceof Error ? error.message : 'Bordje request failed.',
  };
}
