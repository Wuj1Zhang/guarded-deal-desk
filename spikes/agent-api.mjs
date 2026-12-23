// Feasibility check: open an Agent API session, send one message, print the
// reply, and close the session.
//
// Usage, from the repository root:
//   node --env-file=.env spikes/agent-api.mjs ["message"]

import { randomUUID } from "node:crypto";

const API_BASE = "https://api.salesforce.com/einstein/ai-agent/v1";
const TIMEOUT_MS = 30_000;

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set in .env`);
  return value;
}

async function request(label, url, options) {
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

async function getAccessToken(myDomainUrl, clientId, clientSecret) {
  const { access_token: token } = await request(
    "token",
    new URL("/services/oauth2/token", myDomainUrl),
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: clientSecret,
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

const myDomainUrl = requireEnv("SALESFORCE_MY_DOMAIN_URL");
const clientId = requireEnv("SALESFORCE_CLIENT_ID");
const clientSecret = requireEnv("SALESFORCE_CLIENT_SECRET");
const agentId = requireEnv("SALESFORCE_AGENT_ID");
const text = process.argv[2] ?? "Hello, can you hear me?";

const token = await getAccessToken(myDomainUrl, clientId, clientSecret);
const headers = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};

const session = await request(
  "start session",
  `${API_BASE}/agents/${agentId}/sessions`,
  {
    method: "POST",
    headers,
    body: JSON.stringify({
      externalSessionKey: randomUUID(),
      instanceConfig: { endpoint: myDomainUrl },
      streamingCapabilities: { chunkTypes: ["Text"] },
      // Client credentials carry no end user, so the session runs as the user
      // assigned to the agent.
      bypassUser: true,
    }),
  },
);
const sessionUrl = `${API_BASE}/sessions/${session.sessionId}`;

try {
  const reply = await request("send message", `${sessionUrl}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      message: { sequenceId: 1, type: "Text", text },
    }),
  });
  const replyText = (reply.messages ?? [])
    .map((message) => message.message)
    .filter(Boolean)
    .join("\n");
  if (!replyText) {
    throw new Error(`No reply text in response: ${JSON.stringify(reply)}`);
  }
  console.log(`\nuser:  ${text}\nagent: ${replyText}\n`);
} finally {
  await request("end session", sessionUrl, {
    method: "DELETE",
    headers: { ...headers, "x-session-end-reason": "UserRequest" },
  });
}
