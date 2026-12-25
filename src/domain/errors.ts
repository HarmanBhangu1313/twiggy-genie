/** A business rule said no. Safe to show to the caller. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly nextStep?: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
