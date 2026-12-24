export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
