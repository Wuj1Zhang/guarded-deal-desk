export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in .env`);
  return value;
}

export class HttpError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(label: string, status: number, body: string) {
    super(`${label} failed: HTTP ${status} ${body}`);
    this.status = status;
    this.body = body;
  }
}

/** Throws on a network error, a timeout, or a status outside 200 to 299. */
export async function requestJson<T>(
  label: string,
  url: string | URL,
  init: RequestInit,
  timeoutMs = 30_000,
): Promise<T> {
  let response: Response;
  let body: string;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = await response.text();
  } catch (error) {
    throw new Error(`${label} failed: ${String(error)}`, { cause: error });
  }
  if (!response.ok) {
    throw new HttpError(label, response.status, body);
  }
  return (body ? JSON.parse(body) : {}) as T;
}
