import { randomUUID } from "node:crypto";

import { requestJson } from "./http.ts";
import type { Org } from "./salesforce.ts";

const API_BASE = "https://api.salesforce.com/einstein/ai-agent/v1";
const REPLY_TIMEOUT_MS = 90_000;

/**
 * LLM generations to reserve per message. Traces of four turns on 2026-12-30
 * showed 4 for a turn with one action and 5 when it also changed subagent,
 * counting the two built-in response checks.
 */
export const GENERATIONS_PER_TURN = 5;

export interface Deal {
  accountId: string;
  quoteId: string;
  runId: string;
}

interface AgentMessages {
  messages?: { message?: string }[];
}

export class AgentSession {
  readonly greeting: string;
  readonly #url: string;
  readonly #headers: Record<string, string>;
  #sequenceId = 0;

  private constructor(org: Org, sessionId: string, greeting: string) {
    this.#url = `${API_BASE}/sessions/${sessionId}`;
    this.#headers = jsonHeaders(org);
    this.greeting = greeting;
  }

  /** The deal is fixed here. The agent's LLM never sees or sets these ids. */
  static async start(
    org: Org,
    agentId: string,
    deal: Deal,
  ): Promise<AgentSession> {
    const started = await requestJson<AgentMessages & { sessionId: string }>(
      "Start session",
      `${API_BASE}/agents/${agentId}/sessions`,
      {
        method: "POST",
        headers: jsonHeaders(org),
        body: JSON.stringify({
          externalSessionKey: randomUUID(),
          instanceConfig: { endpoint: org.myDomainUrl },
          streamingCapabilities: { chunkTypes: ["Text"] },
          // Run as the agent's own user, not as the user behind the token.
          bypassUser: true,
          variables: [
            { name: "account_id", type: "Text", value: deal.accountId },
            { name: "quote_id", type: "Text", value: deal.quoteId },
            { name: "run_id", type: "Text", value: deal.runId },
          ],
        }),
      },
    );
    return new AgentSession(org, started.sessionId, textOf(started));
  }

  async send(text: string): Promise<string> {
    this.#sequenceId += 1;
    const reply = await requestJson<AgentMessages>(
      "Send message",
      `${this.#url}/messages`,
      {
        method: "POST",
        headers: this.#headers,
        body: JSON.stringify({
          message: { sequenceId: this.#sequenceId, type: "Text", text },
        }),
      },
      REPLY_TIMEOUT_MS,
    );
    const replyText = textOf(reply);
    if (!replyText) {
      throw new Error(`The agent sent no reply text: ${JSON.stringify(reply)}`);
    }
    return replyText;
  }

  async end(): Promise<void> {
    await requestJson("End session", this.#url, {
      method: "DELETE",
      headers: { ...this.#headers, "x-session-end-reason": "UserRequest" },
    });
  }
}

function jsonHeaders(org: Org): Record<string, string> {
  return {
    Authorization: `Bearer ${org.token}`,
    "Content-Type": "application/json",
  };
}

function textOf({ messages = [] }: AgentMessages): string {
  return messages
    .map(({ message }) => message)
    .filter(Boolean)
    .join("\n");
}
