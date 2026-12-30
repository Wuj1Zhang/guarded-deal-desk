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
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${label} failed: HTTP ${response.status} ${body}`);
  }
  return (body ? JSON.parse(body) : {}) as T;
}
