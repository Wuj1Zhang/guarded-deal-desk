// Starts the bridge. Usage, from bridge/: npm start

import { EventEmitter } from "node:events";

import { AgentSession } from "./agentApi.ts";
import { DealDesk } from "./dealDesk.ts";
import { subscribe } from "./events.ts";
import { requireEnv } from "./http.ts";
import { createLogin } from "./salesforce.ts";
import { createBridge } from "./server.ts";

const PORT = Number(process.env.BRIDGE_PORT ?? 3000);

const getOrg = createLogin();
const agentId = requireEnv("SALESFORCE_AGENT_ID");
const orgId = requireEnv("SALESFORCE_ORG_ID");
await getOrg();

const events = new EventEmitter();
createBridge({
  desk: new DealDesk(getOrg),
  startAgent: (deal) => AgentSession.start(getOrg, agentId, deal),
  events,
}).listen(PORT, "127.0.0.1", () =>
  console.log(`Bridge on http://127.0.0.1:${PORT}`),
);
await subscribe({
  getOrg,
  orgId,
  onEvent: (event) => events.emit("deal", event),
  signal: new AbortController().signal,
});
