export interface FieldIssue {
  path: string
  message: string
}

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly issues?: FieldIssue[],
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export const notFound = (message: string) => new HttpError(404, message)
export const unprocessable = (message: string, path?: string) =>
  new HttpError(422, message, path ? [{ path, message }] : undefined)
export const conflict = (message: string) => new HttpError(409, message)
export const unauthorized = (message: string) => new HttpError(401, message)
