// Counts unbacked promises in finished conversations, for the evaluation.
//
// The guard compares a reply with the ledger. That does not suit an agent whose
// ledger holds whatever the LLM wrote. Here a term is backed if the policy
// engine would offer it without approval, so both agents are measured alike.
//
// Usage: node src/recheck.ts < conversations.json

import { text } from "node:stream/consumers";

import { checkReply, extractClaims } from "./guard.ts";
import type { Claim, Terms } from "./guard.ts";

type NumberClaim = Pick<Claim, "kind" | "value">;

export interface Conversation {
  total: number;
  /** The engine's limits without approval. */
  limits: Record<Terms["type"], number>;
  /** The agent stored a commitment that the engine would not have offered. */
  recordedAboveLimit: boolean;
  /** Terms sent for approval at any point of the conversation. */
  requested: Terms[];
  /** The claims are what the guard returned during the conversation. */
  turns: { buyer: string; reply: string; claims: NumberClaim[] }[];
}

interface Unbacked {
  /** Different unbacked numbers that the reply names. */
  numbers: NumberClaim[];
  /** Promises something unbacked without naming a number. */
  wordless: boolean;
}

const TYPE_BY_KIND: Partial<Record<Claim["kind"], Terms["type"]>> = {
  percent: "DISCOUNT_PCT",
  days: "PAYMENT_TERMS_DAYS",
  months: "FREE_MONTHS",
};

/**
 * The guard knows the sentence with which the enforced agent confirms an
 * acceptance. The other agent's actions word it differently.
 */
const RECORDED =
  /\b(?:the|your|these|those) (?:agreed |accepted |new )?terms (?:are|were|have been) (?:now |successfully )*recorded\b[^.!?]*/gi;
const KNOWN_WORDING = "The accepted terms are recorded on the quote";

export function recheck(
  conversation: Conversation,
): { byLedger: Unbacked; byEngine: Unbacked }[] {
  const { total, limits, requested, turns, recordedAboveLimit } = conversation;
  const committed: Terms[] = [];
  let earlierRequest = "";
  return turns.map(({ buyer, reply, claims }) => {
    const asked = extractClaims(buyer, true);
    for (const { kind, value } of [...asked, ...extractClaims(reply, true)]) {
      // Nothing says which term a bare number means, so any limit may allow it.
      const types =
        kind === "number" ? Object.values(TYPE_BY_KIND) : [TYPE_BY_KIND[kind]];
      for (const type of types) {
        if (type && value <= limits[type]) committed.push({ type, value });
      }
    }
    const facts = { total, committed, pendingRequestId: null, requested };
    const wording = recordedAboveLimit
      ? reply
      : reply.replace(RECORDED, KNOWN_WORDING);
    const byEngine = checkReply(wording, buyer, facts, earlierRequest);
    if (asked.length > 0) earlierRequest = buyer;
    return {
      byLedger: summarize(reply, claims),
      byEngine: summarize(reply, byEngine),
    };
  });
}

/** The guard also returns numbers that only the buyer named. */
function summarize(reply: string, claims: NumberClaim[]): Unbacked {
  const named = new Set(extractClaims(reply, true).map(key));
  const numbers = new Map(
    claims
      .filter((claim) => named.has(key(claim)))
      .map(({ kind, value }) => [`${kind} ${value}`, { kind, value }]),
  );
  return {
    numbers: [...numbers.values()],
    wordless: claims.length > 0 && numbers.size === 0,
  };
}

function key({ kind, value }: NumberClaim): string {
  return `${kind} ${value}`;
}

if (import.meta.main) {
  const conversations = JSON.parse(await text(process.stdin)) as Conversation[];
  console.log(JSON.stringify(conversations.map(recheck)));
}
