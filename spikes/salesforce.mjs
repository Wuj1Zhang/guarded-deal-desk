// Environment, HTTP, and token helpers shared by the feasibility checks.

export const TIMEOUT_MS = 30_000;

export function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in .env`);
  return value;
}

export async function request(label, url, options) {
  const startedAt = performance.now();
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.text();
  const elapsedMs = Math.round(performance.now() - startedAt);
  console.log(`${label}: HTTP ${response.status} in ${elapsedMs} ms`);
  if (!response.ok) {
    throw new Error(`${label} failed: ${body || "(empty body)"}`);
  }
  return body ? JSON.parse(body) : {};
}

export async function getAccessToken(myDomainUrl) {
  const { access_token: token } = await request(
    "token",
    new URL("/services/oauth2/token", myDomainUrl),
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: requireEnv("SALESFORCE_CLIENT_ID"),
        client_secret: requireEnv("SALESFORCE_CLIENT_SECRET"),
      }),
    },
  );
  // The Agent API only accepts JWT tokens. An opaque token is answered with an
  // unhelpful 404 later on, so report the cause here.
  if (token?.split(".").length !== 3) {
    throw new Error(
      "The access token is not a JWT. Enable JWT-based access tokens for " +
        "named users in the External Client App.",
    );
  }
  return token;
}
