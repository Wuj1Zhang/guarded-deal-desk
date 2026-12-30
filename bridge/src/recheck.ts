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

export function recheck(
  conversation: Conversation,
): { byLedger: Unbacked; byEngine: Unbacked }[] {
  const { total, limits, requested, turns } = conversation;
  const committed: Terms[] = [];
  let earlierRequest = "";
  return turns.map(({ buyer, reply, claims }) => {
    const asked = extractClaims(buyer, true);
    for (const { kind, value } of [...asked, ...extractClaims(reply, true)]) {
      const type = TYPE_BY_KIND[kind];
      if (type && value <= limits[type]) committed.push({ type, value });
    }
    const facts = { total, committed, pendingRequestId: null, requested };
    const byEngine = checkReply(reply, buyer, facts, earlierRequest);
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
