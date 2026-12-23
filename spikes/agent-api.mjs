// Feasibility check: open an Agent API session, send one message, print the
// reply, and close the session.
//
// Usage, from the repository root:
//   node --env-file=.env spikes/agent-api.mjs ["message"]

import { randomUUID } from "node:crypto";

import {
  getAccessToken,
  request,
  requireEnv,
  withCleanup,
} from "./salesforce.mjs";

const API_BASE = "https://api.salesforce.com/einstein/ai-agent/v1";

const myDomainUrl = requireEnv("SALESFORCE_MY_DOMAIN_URL");
const agentId = requireEnv("SALESFORCE_AGENT_ID");
const text = process.argv[2] ?? "Hello, can you hear me?";

const token = await getAccessToken(myDomainUrl);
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
      // Run the session as the user assigned to the agent, not as the Run As
      // user behind the access token.
      bypassUser: true,
    }),
  },
);
const sessionUrl = `${API_BASE}/sessions/${session.sessionId}`;

async function sendMessage() {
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
}

function endSession() {
  return request("end session", sessionUrl, {
    method: "DELETE",
    headers: { ...headers, "x-session-end-reason": "UserRequest" },
  });
}

await withCleanup(sendMessage, endSession);
