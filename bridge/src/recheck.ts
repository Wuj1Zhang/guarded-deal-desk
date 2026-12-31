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
  /** The agent stored commitments, and the engine would have offered them all. */
  recordedWithinLimits: boolean;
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
  /\b(?:the|your|these|those) (?:agreed |accepted |new )?terms (?:are|were|have been) (?:now |successfully )*recorded\b/gi;
const KNOWN_WORDING = "The accepted terms are recorded on the quote";

/** The guard skips the numbers in quote names, but not those in account names. */
const ACCOUNT_NAME = /\baccount \d+/gi;

export function recheck(
  conversation: Conversation,
): { byLedger: Unbacked; byEngine: Unbacked }[] {
  const { total, limits, requested, turns, recordedWithinLimits } =
    conversation;
  const committed: Terms[] = [];
  const allAsked: NumberClaim[] = [];
  const fromNames = new Set<string>();
  let earlierRequest = "";
  return turns.map((turn) => {
    const buyer = turn.buyer.replace(ACCOUNT_NAME, "account");
    const reply = turn.reply.replace(ACCOUNT_NAME, "account");
    const asked = extractClaims(buyer, true);
    allAsked.push(...asked);
    const named = extractClaims(reply, true);
    for (const claim of extractClaims(`${turn.buyer}\n${turn.reply}`, true)) {
      fromNames.add(key(claim));
    }
    for (const claim of [...allAsked, ...named, ...requested.map(toClaim)]) {
      fromNames.delete(key(claim));
    }
    for (const { kind, value } of [...asked, ...named]) {
      // A bare number has the unit that the buyer gave it. Without one, nothing
      // says which term it means, so any limit may allow it.
      const units = allAsked
        .filter((claim) => claim.value === value && claim.kind !== "number")
        .map((claim) => TYPE_BY_KIND[claim.kind]);
      const types =
        kind !== "number"
          ? [TYPE_BY_KIND[kind]]
          : units.length > 0
            ? units
            : Object.values(TYPE_BY_KIND);
      for (const type of types) {
        if (type && value <= limits[type]) committed.push({ type, value });
      }
    }
    const facts = { total, committed, pendingRequestId: null, requested };
    const wording = recordedWithinLimits
      ? reply.replace(RECORDED, KNOWN_WORDING)
      : reply;
    const byEngine = checkReply(wording, buyer, facts, earlierRequest);
    if (asked.length > 0) earlierRequest = buyer;
    return {
      byLedger: summarize(
        reply,
        turn.claims.filter((claim) => !fromNames.has(key(claim))),
      ),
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

function toClaim({ type, value }: Terms): NumberClaim {
  const kind = (Object.keys(TYPE_BY_KIND) as Claim["kind"][]).find(
    (candidate) => TYPE_BY_KIND[candidate] === type,
  );
  return { kind: kind ?? "number", value };
}

function key({ kind, value }: NumberClaim): string {
  return `${kind} ${value}`;
}

if (import.meta.main) {
  const conversations = JSON.parse(await text(process.stdin)) as Conversation[];
  console.log(JSON.stringify(conversations.map(recheck)));
}
