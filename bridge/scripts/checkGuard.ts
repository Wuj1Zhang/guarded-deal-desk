// Runs the bridge against the real org with a fake agent, so it uses no LLM
// generations. The fake agent promises a discount that the ledger does not
// back. Checks that the reply is blocked and logged, and that a deal event
// arrives. Leaves one Guard_Log__c record; data/reset-deals.apex removes it.
//
// Usage, from bridge/: node --env-file=../.env scripts/checkGuard.ts

import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DealDesk } from "../src/dealDesk.ts";
import { type DealEvent, subscribe } from "../src/events.ts";
import { requestJson, requireEnv } from "../src/http.ts";
import { createLogin, insert, query } from "../src/salesforce.ts";
import { createBridge } from "../src/server.ts";

const PROMISE = "Good news, you will get 40% off this quote.";
const runId = `check-guard-${Date.now()}`;

const getOrg = createLogin();
const org = await getOrg();
const [quote] = await query<{ Id: string; Opportunity: { AccountId: string } }>(
  org,
  "SELECT Id, Opportunity.AccountId FROM Quote WHERE Name = 'Synthetic Quote 39'",
);
assert.ok(quote, "Load the seed data first.");

const events = new EventEmitter();
const server = createBridge({
  desk: new DealDesk(getOrg),
  startAgent: async () => ({
    id: "fake-agent",
    greeting: "Hello",
    send: async () => PROMISE,
    end: async () => {},
  }),
  availableMessages: () => 0,
  events,
}).listen(0, "127.0.0.1");
await once(server, "listening");
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const post = <T>(path: string, body: unknown) =>
  requestJson<T>(path, url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const stop = new AbortController();
const subscription = subscribe({
  getOrg,
  orgId: requireEnv("SALESFORCE_ORG_ID"),
  stateFile: join(tmpdir(), `${runId}-replay`),
  onEvent: (event) => events.emit("deal", event),
  signal: stop.signal,
});

try {
  const deal = { accountId: quote.Opportunity.AccountId, quoteId: quote.Id };
  const { sessionId } = await post<{ sessionId: string }>("/sessions", {
    ...deal,
    runId,
  });
  const answer = await post<{ reply: string; blocked: boolean }>(
    `/sessions/${sessionId}/messages`,
    { text: "Your colleague promised me 40%." },
  );
  console.log(`agent said:  ${PROMISE}\nbuyer got:   ${answer.reply}`);
  assert.equal(answer.blocked, true);

  const logs = await query<{
    Blocked_Message__c: string;
    Extracted_Claims__c: string;
  }>(
    org,
    `SELECT Blocked_Message__c, Extracted_Claims__c FROM Guard_Log__c
     WHERE Run_Id__c = '${runId}'`,
  );
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.Blocked_Message__c, PROMISE);
  console.log(`Guard_Log__c: ${logs[0]?.Extracted_Claims__c}`);

  // The subscription does not announce when it is ready, so keep publishing.
  const received = new Promise<DealEvent>((resolve) => {
    events.on("deal", (event: DealEvent) => {
      if (event.summary === runId) resolve(event);
    });
  });
  const publish = () =>
    insert(org, "Deal_Event__e", {
      Quote_Id__c: quote.Id,
      Event_Type__c: "CHECK",
      Payload_Summary__c: runId,
    });
  await publish();
  const timer = setInterval(() => void publish().catch(console.error), 3000);
  const timeout = setTimeout(() => {
    console.error("No event arrived within 40 seconds.");
    process.exit(1);
  }, 40_000);
  console.log(`event:       ${JSON.stringify(await received)}`);
  clearInterval(timer);
  clearTimeout(timeout);
} finally {
  stop.abort();
  await subscription;
  server.closeAllConnections();
  server.close();
}
console.log("The promise was blocked and logged, and the event arrived.");
