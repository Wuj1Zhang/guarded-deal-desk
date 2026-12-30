import type { Claim, Facts, Terms } from "./guard.ts";
import { HttpError, requestJson } from "./http.ts";
import { API_PATH, type GetOrg, insert, jsonHeaders } from "./salesforce.ts";

const REST_PATH = "/services/apexrest/deal-desk";
const MAX_CLAIMS_LENGTH = 5000;

export interface QuoteFacts extends Facts {
  quoteName: string;
}

export interface BlockedReply {
  quoteId: string;
  sessionId: string;
  runId: string;
  message: string;
  claims: Claim[];
}

export interface Decision {
  /** Null if the request could not be decided. */
  status: string | null;
  reason: string | null;
}

export interface Deals {
  quotes: {
    id: string;
    name: string;
    total: number | null;
    accountId: string;
    account: string;
    tier: string | null;
  }[];
  /** Requests that wait for a decision, with the terms to decide on. */
  approvals: {
    id: string;
    quoteId: string;
    approver: string;
    reason: string;
    terms: Terms[];
  }[];
}

const DEALS_QUERY = `query Deals {
  uiapi {
    query {
      Quote(first: 200, orderBy: { Name: { order: ASC } }) {
        edges {
          node {
            Id
            Name { value }
            Subtotal { value }
            Opportunity {
              AccountId { value }
              Account { Name { value } Tier__c { value } }
            }
          }
        }
      }
      Approval_Request__c(
        first: 200
        where: { Status__c: { eq: "PENDING" } }
        orderBy: { Name: { order: ASC } }
      ) {
        edges {
          node {
            Id
            Quote__c { value }
            Approver_Level__c { value }
            Reason_Summary__c { value }
            Discount_Decision__c { value }
            Requested_Discount__c { value }
            Payment_Decision__c { value }
            Requested_Payment_Days__c { value }
            Free_Months_Decision__c { value }
            Requested_Free_Months__c { value }
          }
        }
      }
    }
  }
}`;

interface Field<T> {
  value: T;
}
type Decided = Field<string | null>;
type Requested = Field<number | null>;
interface QuoteNode {
  Id: string;
  Name: Field<string>;
  Subtotal: Field<number | null>;
  Opportunity: {
    AccountId: Field<string>;
    Account: { Name: Field<string>; Tier__c: Field<string | null> };
  };
}
interface RequestNode {
  Id: string;
  Quote__c: Field<string>;
  Approver_Level__c: Field<string>;
  Reason_Summary__c: Field<string>;
  Discount_Decision__c: Decided;
  Requested_Discount__c: Requested;
  Payment_Decision__c: Decided;
  Requested_Payment_Days__c: Requested;
  Free_Months_Decision__c: Decided;
  Requested_Free_Months__c: Requested;
}
interface Nodes<T> {
  edges: { node: T }[];
}

/** The ledger, the guard log, and approval decisions in Salesforce. */
export class DealDesk {
  readonly #getOrg: GetOrg;

  constructor(getOrg: GetOrg) {
    this.#getOrg = getOrg;
  }

  /** Returns null if the account has no such quote. */
  async facts(accountId: string, quoteId: string): Promise<QuoteFacts | null> {
    const org = await this.#getOrg();
    const url = new URL(
      `${REST_PATH}/facts/${encodeURIComponent(quoteId)}`,
      org.myDomainUrl,
    );
    url.searchParams.set("accountId", accountId);
    try {
      return await requestJson<QuoteFacts>("Read quote facts", url, {
        headers: jsonHeaders(org),
      });
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  }

  /** All quotes and pending approval requests, for the console. */
  async deals(): Promise<Deals> {
    const org = await this.#getOrg();
    const { data, errors } = await requestJson<{
      data: {
        uiapi: {
          query: {
            Quote: Nodes<QuoteNode>;
            Approval_Request__c: Nodes<RequestNode>;
          };
        };
      } | null;
      errors?: unknown[];
    }>("Read deals", new URL(`${API_PATH}/graphql`, org.myDomainUrl), {
      method: "POST",
      headers: jsonHeaders(org),
      body: JSON.stringify({ query: DEALS_QUERY }),
    });
    // A failed query still answers with HTTP 200.
    if (!data || errors?.length) {
      throw new Error(`Read deals failed: ${JSON.stringify(errors)}`);
    }
    const { Quote, Approval_Request__c } = data.uiapi.query;
    return {
      quotes: Quote.edges.map(({ node }) => ({
        id: node.Id,
        name: node.Name.value,
        total: node.Subtotal.value,
        accountId: node.Opportunity.AccountId.value,
        account: node.Opportunity.Account.Name.value,
        tier: node.Opportunity.Account.Tier__c.value,
      })),
      approvals: Approval_Request__c.edges.map(({ node }) => ({
        id: node.Id,
        quoteId: node.Quote__c.value,
        approver: node.Approver_Level__c.value,
        reason: node.Reason_Summary__c.value,
        terms: openTerms(node),
      })),
    };
  }

  async logBlocked(entry: BlockedReply): Promise<void> {
    await insert(await this.#getOrg(), "Guard_Log__c", {
      Quote__c: entry.quoteId,
      Session_Id__c: entry.sessionId,
      Run_Id__c: entry.runId,
      Blocked_Message__c: entry.message,
      Extracted_Claims__c: JSON.stringify(entry.claims).slice(
        0,
        MAX_CLAIMS_LENGTH,
      ),
      Reason__c: "States terms that are not backed by the ledger",
    });
  }

  async decide(requestId: string, approve: boolean): Promise<Decision> {
    const org = await this.#getOrg();
    try {
      return await requestJson<Decision>(
        "Decide approval request",
        new URL(
          `${REST_PATH}/approvals/${encodeURIComponent(requestId)}`,
          org.myDomainUrl,
        ),
        {
          method: "POST",
          headers: jsonHeaders(org),
          body: JSON.stringify({ approve }),
        },
      );
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        return JSON.parse(error.body) as Decision;
      }
      throw error;
    }
  }
}

/** Leaves out terms that the request only lists for information. */
function openTerms(node: RequestNode): Terms[] {
  const all = [
    ["DISCOUNT_PCT", node.Discount_Decision__c, node.Requested_Discount__c],
    [
      "PAYMENT_TERMS_DAYS",
      node.Payment_Decision__c,
      node.Requested_Payment_Days__c,
    ],
    [
      "FREE_MONTHS",
      node.Free_Months_Decision__c,
      node.Requested_Free_Months__c,
    ],
  ] as const;
  return all.flatMap(([type, decision, { value }]) =>
    decision.value === "NEEDS_APPROVAL" && value !== null
      ? [{ type, value }]
      : [],
  );
}
