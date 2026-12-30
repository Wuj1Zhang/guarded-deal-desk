import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { DealDesk } from "../src/dealDesk.ts";

const desk = new DealDesk(async () => ({
  myDomainUrl: "https://example.my.salesforce.com",
  token: "t",
}));
const field = (value: unknown) => ({ value });
const answer = (body: unknown) =>
  mock.method(globalThis, "fetch", async () => Response.json(body));

afterEach(() => mock.restoreAll());

test("lists quotes and only the terms that wait for a decision", async () => {
  const quote = {
    Id: "0Q0A",
    Name: field("Synthetic Quote 30"),
    Subtotal: field(20000),
    Opportunity: {
      AccountId: field("001A"),
      Account: {
        Name: field("Synthetic Account 01"),
        Tier__c: field("Enterprise"),
      },
    },
  };
  const request = {
    Id: "a00A",
    Quote__c: field("0Q0A"),
    Approver_Level__c: field("SALES_MANAGER"),
    Reason_Summary__c: field("18% needs approval."),
    Discount_Decision__c: field("NEEDS_APPROVAL"),
    Requested_Discount__c: field(18),
    Payment_Decision__c: field("AUTO_APPROVE"),
    Requested_Payment_Days__c: field(45),
    Free_Months_Decision__c: field(null),
    Requested_Free_Months__c: field(null),
  };
  answer({
    data: {
      uiapi: {
        query: {
          Quote: { edges: [{ node: quote }] },
          Approval_Request__c: { edges: [{ node: request }] },
        },
      },
    },
    errors: [],
  });

  assert.deepEqual(await desk.deals(), {
    quotes: [
      {
        id: "0Q0A",
        name: "Synthetic Quote 30",
        total: 20000,
        accountId: "001A",
        account: "Synthetic Account 01",
        tier: "Enterprise",
      },
    ],
    approvals: [
      {
        id: "a00A",
        quoteId: "0Q0A",
        approver: "SALES_MANAGER",
        reason: "18% needs approval.",
        terms: [{ type: "DISCOUNT_PCT", value: 18 }],
      },
    ],
  });
});

test("fails if GraphQL reports an error with HTTP 200", async () => {
  answer({ data: null, errors: [{ message: "No such field" }] });
  await assert.rejects(desk.deals(), /No such field/);
});
