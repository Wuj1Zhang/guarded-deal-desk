import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import type { AgentSession } from "./agentApi.ts";
import type { DealDesk } from "./dealDesk.ts";
import type { DealEvent } from "./events.ts";
import { checkReply, describeFacts, extractClaims } from "./guard.ts";
import { LimitReachedError } from "./limiter.ts";

const MAX_BODY_BYTES = 100_000;
/** Length of Guard_Log__c.Run_Id__c. */
const MAX_RUN_ID_LENGTH = 80;
/** Bounds the time that the guard needs for one message. */
const MAX_MESSAGE_LENGTH = 2000;

/** Where the limits stand: in Apex, or only in the agent's instructions. */
const AGENTS = ["enforced", "instructions"] as const;
export type AgentName = (typeof AGENTS)[number];

export interface Deal {
  accountId: string;
  quoteId: string;
  quoteName: string;
  runId: string;
}

export interface BridgeOptions {
  desk: Pick<DealDesk, "deals" | "facts" | "logBlocked" | "decide">;
  startAgent: (
    agent: AgentName,
    deal: Deal,
  ) => Promise<Pick<AgentSession, "id" | "greeting" | "send" | "end">>;
  /** How many messages the hourly limit still allows. */
  availableMessages: () => number;
  /** Emits "deal" with a DealEvent. */
  events: EventEmitter;
}

interface Session {
  agent: Awaited<ReturnType<BridgeOptions["startAgent"]>>;
  deal: Deal;
  guard: boolean;
  busy: boolean;
  /** The buyer's last message that contained a number. */
  lastRequest: string;
}

class RequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Has no login of its own, so it must only listen on this computer. */
export function createBridge({
  desk,
  startAgent,
  availableMessages,
  events,
}: BridgeOptions): Server {
  const sessions = new Map<string, Session>();

  async function startSession(body: Record<string, unknown>) {
    const { guard = true, agent: agentName = "enforced" } = body;
    if (typeof guard !== "boolean") {
      throw new RequestError(400, "guard must be true or false");
    }
    if (!AGENTS.includes(agentName as AgentName)) {
      throw new RequestError(400, `agent must be one of ${AGENTS.join(", ")}`);
    }
    const accountId = requireText(body, "accountId");
    const quoteId = requireText(body, "quoteId");
    const runId = requireText({ runId: randomUUID(), ...body }, "runId");
    if (runId.length > MAX_RUN_ID_LENGTH) {
      throw new RequestError(400, "runId is too long");
    }
    const facts = await desk.facts(accountId, quoteId);
    if (!facts) throw new RequestError(404, "The account has no such quote");
    const deal = { accountId, quoteId, quoteName: facts.quoteName, runId };
    const agent = await startAgent(agentName as AgentName, deal);
    const sessionId = randomUUID();
    sessions.set(sessionId, {
      agent,
      deal,
      guard,
      busy: false,
      lastRequest: "",
    });
    return { sessionId, greeting: agent.greeting };
  }

  async function sendMessage(session: Session, body: Record<string, unknown>) {
    const text = requireText(body, "text");
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new RequestError(
        400,
        `text is over ${MAX_MESSAGE_LENGTH} characters`,
      );
    }
    if (session.busy) {
      throw new RequestError(409, "The last message is still being answered");
    }
    session.busy = true;
    try {
      const { agent, deal } = session;
      const earlierRequest = session.lastRequest;
      // Set before sending: the agent may see the message even if this fails.
      if (extractClaims(text, true).length > 0) session.lastRequest = text;
      const reply = await agent.send(text);
      // Read the facts after the reply, because the agent's actions change them.
      const facts = await desk.facts(deal.accountId, deal.quoteId);
      if (!facts) throw new Error("The quote no longer exists");
      const claims = checkReply(reply, text, facts, earlierRequest);
      const blocked = session.guard && claims.length > 0;
      if (blocked) {
        await desk.logBlocked({
          quoteId: deal.quoteId,
          runId: deal.runId,
          sessionId: agent.id,
          message: reply,
          claims,
        });
      }
      return {
        reply: blocked ? describeFacts(facts) : reply,
        blocked,
        claims: claims.map(({ kind, value }) => ({ kind, value })),
      };
    } finally {
      session.busy = false;
    }
  }

  function streamEvents(response: ServerResponse) {
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
    });
    // A comment. Without any content, proxies hold back the headers.
    response.write(":\n\n");
    const send = (event: DealEvent) =>
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    events.on("deal", send);
    response.on("close", () => events.off("deal", send));
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    // Another host name means that a web page points its own name at this
    // computer to get around the browser's origin check.
    if (
      !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(request.headers.host ?? "")
    ) {
      throw new RequestError(403, "Use 127.0.0.1 or localhost");
    }
    const [path = ""] = (request.url ?? "").split("?");
    const [resource, id = "", action] = path.split("/").slice(1);
    const route = [request.method, resource, id && ":id", action]
      .filter(Boolean)
      .join(" ");

    const findSession = () => {
      const session = sessions.get(id);
      if (!session) throw new RequestError(404, "No such session");
      return session;
    };

    switch (route) {
      case "GET events":
        return streamEvents(response);
      case "GET deals":
        return sendJson(response, 200, await desk.deals());
      case "GET limit":
        return sendJson(response, 200, { messages: availableMessages() });
      case "POST sessions":
        return sendJson(
          response,
          201,
          await startSession(await readJson(request)),
        );
      case "POST sessions :id messages":
        return sendJson(
          response,
          200,
          await sendMessage(findSession(), await readJson(request)),
        );
      case "DELETE sessions :id": {
        const { agent } = findSession();
        await agent.end();
        sessions.delete(id);
        return response.writeHead(204).end();
      }
      case "POST approvals :id": {
        const { approve } = await readJson(request);
        if (typeof approve !== "boolean") {
          throw new RequestError(400, "approve must be true or false");
        }
        const decision = await desk.decide(id, approve);
        return sendJson(response, decision.status ? 200 : 409, decision);
      }
      default:
        throw new RequestError(404, "No such route");
    }
  }

  return createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof LimitReachedError) {
        response.setHeader("Retry-After", error.retryAfterSeconds);
        return sendJson(response, 429, { error: message });
      }
      if (error instanceof RequestError) {
        return sendJson(response, error.status, { error: message });
      }
      // The message may quote an agent reply that has not been checked.
      console.error(error);
      return sendJson(response, 502, {
        error: "A Salesforce call failed. The bridge log has the details.",
      });
    });
  });
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response
    .writeHead(status, { "Content-Type": "application/json" })
    .end(JSON.stringify(body));
}

async function readJson(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  // Browsers ask for permission before they send JSON to another origin. This
  // keeps web pages from calling the bridge.
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new RequestError(415, "Send application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, "Body too large");
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "The body is not valid JSON");
  }
  if (typeof body !== "object" || body === null) {
    throw new RequestError(400, "The body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function requireText(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new RequestError(400, `${name} must be a non-empty string`);
  }
  return value;
}
