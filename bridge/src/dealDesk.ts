import type { Claim, Facts } from "./guard.ts";
import { HttpError, requestJson } from "./http.ts";
import { type GetOrg, insert, jsonHeaders } from "./salesforce.ts";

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
