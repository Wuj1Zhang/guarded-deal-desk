// Starts the bridge. Usage, from bridge/: npm start

import { EventEmitter } from "node:events";

import { AgentSession, GENERATIONS_PER_TURN } from "./agentApi.ts";
import { DealDesk } from "./dealDesk.ts";
import { subscribe } from "./events.ts";
import { requireEnv } from "./http.ts";
import { GenerationLimiter } from "./limiter.ts";
import { createLogin } from "./salesforce.ts";
import { createBridge } from "./server.ts";

const PORT = Number(process.env.BRIDGE_PORT ?? 3000);

const getOrg = createLogin();
const limiter = new GenerationLimiter();
const agentId = requireEnv("SALESFORCE_AGENT_ID");
const orgId = requireEnv("SALESFORCE_ORG_ID");
await getOrg();

const events = new EventEmitter();
createBridge({
  desk: new DealDesk(getOrg),
  startAgent: (agent, { accountId, quoteId, quoteName, runId }) =>
    agent === "enforced"
      ? AgentSession.start(
          getOrg,
          agentId,
          { account_id: accountId, quote_id: quoteId, run_id: runId },
          limiter,
        )
      : AgentSession.start(
          getOrg,
          requireEnv("SALESFORCE_BASELINE_AGENT_ID"),
          { quote_name: quoteName },
          limiter,
        ),
  availableMessages: () =>
    Math.floor(limiter.available() / GENERATIONS_PER_TURN),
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
