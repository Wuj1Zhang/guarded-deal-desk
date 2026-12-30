export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in .env`);
  return value;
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
    throw new Error(`${label} failed: HTTP ${response.status} ${body}`);
  }
  return (body ? JSON.parse(body) : {}) as T;
}
