import type { Cache } from "./cache";
import { MS_PER_SECOND } from "./time";

export const TOO_MANY_REQUESTS = 429;

/** Writes the progress line of one reader. A null step removes the line. A null count shows the step with no number. */
export type ProgressLine = (
  step: string | null,
  remaining?: number | null,
) => void;

/** What a client needs from the page to send spaced, cancellable requests. */
export interface ClientDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Cancels pending fetches when the dashboard closes or a required read fails. */
  signal?: AbortSignal;
  /** Rejects when the dashboard closes, which stops the run. */
  sleep: (ms: number) => Promise<void>;
  cache: Cache;
  progress: (step: string, remaining: number | null) => void;
  /** Clock in milliseconds, replaced in tests. */
  now?: () => number;
}

/**
 * Reads the Retry-After header of an answer.
 * @param response - Browsers hide this header from other origins, so it can be absent on a 429 answer.
 * @returns Milliseconds to wait, or 0 when the header is absent.
 */
export function retryAfterMs(response: Response): number {
  return Number(response.headers.get("Retry-After")) * MS_PER_SECOND;
}
