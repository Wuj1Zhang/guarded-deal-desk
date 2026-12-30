import { requestJson, requireEnv } from "./http.ts";

export const API_PATH = "/services/data/v68.0";
const RENEW_BEFORE_EXPIRY_MS = 5 * 60_000;

export interface Org {
  myDomainUrl: string;
  token: string;
}

export type GetOrg = () => Promise<Org>;

/** Reuses one login until shortly before its token expires. */
export function createLogin(): GetOrg {
  let org: Org | undefined;
  return async () => {
    if (!org || expiryOf(org.token) - Date.now() < RENEW_BEFORE_EXPIRY_MS) {
      org = await connect();
    }
    return org;
  };
}

/** Logs in with the client credentials flow of the External Client App. */
export async function connect(): Promise<Org> {
  const myDomainUrl = requireEnv("SALESFORCE_MY_DOMAIN_URL");
  const { access_token: token } = await requestJson<{ access_token: string }>(
    "Login",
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
  // The Agent API answers an opaque token with a misleading 404.
  if (token.split(".").length !== 3) {
    throw new Error(
      "The access token is not a JWT. Enable JWT-based access tokens for " +
        "named users in the External Client App.",
    );
  }
  return { myDomainUrl, token };
}

/** Returns the first page only, which is enough for one quote's records. */
export async function query<T>(org: Org, soql: string): Promise<T[]> {
  const url = new URL(`${API_PATH}/query`, org.myDomainUrl);
  url.searchParams.set("q", soql);
  const { records } = await requestJson<{ records: T[] }>("Query", url, {
    headers: { Authorization: `Bearer ${org.token}` },
  });
  return records;
}

/** Inserts one record. */
export async function insert(
  org: Org,
  object: string,
  fields: Record<string, unknown>,
): Promise<void> {
  await requestJson(
    `Insert ${object}`,
    new URL(`${API_PATH}/sobjects/${object}`, org.myDomainUrl),
    { method: "POST", headers: jsonHeaders(org), body: JSON.stringify(fields) },
  );
}

export function jsonHeaders(org: Org): Record<string, string> {
  return {
    Authorization: `Bearer ${org.token}`,
    "Content-Type": "application/json",
  };
}

function expiryOf(token: string): number {
  const claims = Buffer.from(token.split(".")[1] ?? "", "base64url").toString();
  return (JSON.parse(claims) as { exp: number }).exp * 1000;
}
