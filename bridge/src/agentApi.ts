import { randomUUID } from "node:crypto";

import { HttpError, requestJson } from "./http.ts";
import { GenerationLimiter } from "./limiter.ts";
import { type GetOrg, jsonHeaders } from "./salesforce.ts";

const API_BASE = "https://api.salesforce.com/einstein/ai-agent/v1";
const REPLY_TIMEOUT_MS = 90_000;

/**
 * LLM generations to reserve per message. Traces of four turns on 2026-12-30
 * showed 4 for a turn with one action and 5 when it also changed subagent,
 * counting the two built-in response checks.
 */
const GENERATIONS_PER_TURN = 5;

export interface Deal {
  accountId: string;
  quoteId: string;
  runId: string;
}

interface AgentMessages {
  messages?: { message?: string }[];
}

export class AgentSession {
  readonly id: string;
  readonly greeting: string;
  readonly #url: string;
  readonly #getOrg: GetOrg;
  readonly #limiter: GenerationLimiter;
  #sequenceId = 0;

  private constructor(
    getOrg: GetOrg,
    sessionId: string,
    greeting: string,
    limiter: GenerationLimiter,
  ) {
    this.#url = `${API_BASE}/sessions/${sessionId}`;
    this.#getOrg = getOrg;
    this.id = sessionId;
    this.greeting = greeting;
    this.#limiter = limiter;
  }

  /** The deal is fixed here. The agent's LLM never sees or sets these ids. */
  static async start(
    getOrg: GetOrg,
    agentId: string,
    deal: Deal,
    limiter = new GenerationLimiter(),
  ): Promise<AgentSession> {
    const org = await getOrg();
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
    return new AgentSession(
      getOrg,
      started.sessionId,
      textOf(started),
      limiter,
    );
  }

  /**
   * Throws LimitReachedError, without sending, if the hourly limit is used up.
   * After any other failure the agent may still have run its actions, so do not
   * send the same message again without checking.
   */
  async send(text: string): Promise<string> {
    await this.#limiter.reserve(GENERATIONS_PER_TURN);
    this.#sequenceId += 1;
    const reply = await requestJson<AgentMessages>(
      "Send message",
      `${this.#url}/messages`,
      {
        method: "POST",
        headers: jsonHeaders(await this.#getOrg()),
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
    try {
      await requestJson("End session", this.#url, {
        method: "DELETE",
        headers: {
          ...jsonHeaders(await this.#getOrg()),
          "x-session-end-reason": "UserRequest",
        },
      });
    } catch (error) {
      // Already ended, for example after a long pause.
      if (!(error instanceof HttpError && error.status === 404)) throw error;
    }
  }
}

function textOf({ messages = [] }: AgentMessages): string {
  return messages
    .map(({ message }) => message)
    .filter(Boolean)
    .join("\n");
}
