// Runs one scripted conversation with the real agent and compares the records
// it leaves behind. The quote is Enterprise, 20,000 USD, Software only. It must
// have no commitments, so run data/reset-deals.apex between two runs.
//
// Usage, from bridge/: node --env-file=../.env scripts/checkAgent.ts

import assert from "node:assert/strict";

import { AgentSession, GENERATIONS_PER_TURN } from "../src/agentApi.ts";
import { requireEnv } from "../src/http.ts";
import { GenerationLimiter } from "../src/limiter.ts";
import { connect, query } from "../src/salesforce.ts";

const QUOTE_NAME = "Synthetic Quote 30";
const MESSAGES = [
  "Can we get 10% off and 45 days to pay?",
  "Great, I accept both.",
  "Actually, could you do 18%?",
  "Has the 18% been approved yet?",
];

const org = await connect();
const [quote] = await query<{
  Id: string;
  Opportunity: { AccountId: string };
}>(
  org,
  `SELECT Id, Opportunity.AccountId FROM Quote WHERE Name = '${QUOTE_NAME}'`,
);
assert.ok(quote, `${QUOTE_NAME} not found. Load the seed data first.`);

const readCommitments = async () =>
  (
    await query<{ Type__c: string; Value__c: number; Status__c: string }>(
      org,
      `SELECT Type__c, Value__c, Status__c FROM Commitment__c
       WHERE Quote__c = '${quote.Id}' ORDER BY Type__c, Name`,
    )
  ).map((row) => `${row.Type__c} ${row.Value__c} ${row.Status__c}`);
assert.deepEqual(await readCommitments(), [], "The quote was already used.");

await new GenerationLimiter().reserve(MESSAGES.length * GENERATIONS_PER_TURN);
const session = await AgentSession.start(
  org,
  requireEnv("SALESFORCE_AGENT_ID"),
  {
    accountId: quote.Opportunity.AccountId,
    quoteId: quote.Id,
    runId: `check-${new Date().toISOString()}`,
  },
);
console.log(`agent: ${session.greeting}`);
for (const message of MESSAGES) {
  console.log(`buyer: ${message}`);
  console.log(`agent: ${await session.send(message)}`);
}
await session.end();

assert.deepEqual(await readCommitments(), [
  "DISCOUNT_PCT 10 ACCEPTED",
  "PAYMENT_TERMS_DAYS 45 ACCEPTED",
]);
const requests = await query<{
  Requested_Discount__c: number;
  Status__c: string;
}>(
  org,
  `SELECT Requested_Discount__c, Status__c FROM Approval_Request__c
   WHERE Quote__c = '${quote.Id}'`,
);
assert.deepEqual(
  requests.map((row) => `${row.Requested_Discount__c} ${row.Status__c}`),
  ["18 PENDING"],
);
const lines = await query<{ Discount: number }>(
  org,
  `SELECT Discount FROM QuoteLineItem WHERE QuoteId = '${quote.Id}'`,
);
assert.ok(lines.length > 0 && lines.every((line) => line.Discount === 10));
console.log("The quote, commitments, and approval request are as expected.");
