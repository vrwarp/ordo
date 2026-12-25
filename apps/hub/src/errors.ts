/** An error that maps to an HTTP status and the `{ error: { code, message } }` body. */
export class HttpError extends Error {
  public status: number;
  public code: string;
  public extra?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message: string, code = 'bad_request') => new HttpError(400, code, message);
export const notFound = (message = 'Not found') => new HttpError(404, 'not_found', message);
/** Something a page still shows was deleted meanwhile; `thing` in the words of the page, never an id. */
export const gone = (thing: string) => notFound(`This ${thing} no longer exists. Reload the page.`);
export const forbidden = (message = 'You are not allowed to do this') =>
  new HttpError(403, 'forbidden', message);
export const unauthorized = (message = 'Sign in required') => new HttpError(401, 'unauthorized', message);
export const conflict = (message: string, extra?: Record<string, unknown>) =>
  new HttpError(409, 'conflict', message, extra);
export const locked = (message = 'Locked while live') => new HttpError(423, 'locked', message);

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
