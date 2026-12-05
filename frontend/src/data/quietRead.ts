/**
 * A read the admin did not press for, sent with the admin token: the shell's
 * minute check of the overview and the printers, a page re-reading itself
 * when it is entered, the QR page's printer state and recent labels.
 *
 * The shared `api` helper answers a 401 by dropping the session and going to
 * the sign-in page. For a request the admin made that is right; for one made
 * in the background it throws away whatever they were doing (an open QR label
 * waiting to be checked, a half-filled form) over something they did not do.
 * Here a 401 is only a failed read: the session stays, so the next thing the
 * admin does that needs it meets the 401 through `api` and goes to sign-in as
 * it always has, with the way back to this screen.
 *
 * No `window` access, so the stores that use it still load in Node.
 */
import { adminAuthHeader, ApiError, apiUrl } from '@/api/client';
import { readApiError } from '@/api/errors';

/** What a quiet read says when the session has expired. */
export const SESSION_EXPIRED = 'Your admin session has expired.';

/** GET `path` with the admin token. Rejects with an `ApiError` (status 401 included) and never leaves the page. */
export async function readQuietly<T>(path: string): Promise<T> {
  const response = await fetch(apiUrl(path), { method: 'GET', headers: adminAuthHeader() });
  if (!response.ok) {
    throw new ApiError(response.status, response.status === 401 ? SESSION_EXPIRED : await readApiError(response));
  }
  return (await response.json()) as T;
}
