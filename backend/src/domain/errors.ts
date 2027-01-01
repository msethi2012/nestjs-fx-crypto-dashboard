export class AppError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'AppError';
  }
}

export function badRequest(message: string): never {
  throw new AppError(400, message);
}
