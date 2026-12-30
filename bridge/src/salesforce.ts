import { requestJson, requireEnv } from "./http.ts";

const API_PATH = "/services/data/v68.0";

export interface Org {
  myDomainUrl: string;
  token: string;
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
