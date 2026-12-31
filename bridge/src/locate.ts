// Repeats the guard's check of finished conversations, for the people who judge
// the blocked replies. The evaluation saves which numbers the guard objected to,
// but not where they are in the reply.
//
// Usage: node src/locate.ts < conversations.json

import { text } from "node:stream/consumers";

import { checkReply, extractClaims } from "./guard.ts";
import type { Claim, Terms } from "./guard.ts";

export interface Conversation {
  total: number;
  turns: {
    buyer: string;
    reply: string;
    /** The ledger when the guard ran, or null for a reply to leave out. */
    facts: { committed: Terms[]; requested: Terms[] } | null;
  }[];
}

/** False if the guard took the number from a request and not from the reply. */
type LocatedClaim = Claim & { inReply: boolean };

export function locate({ total, turns }: Conversation): LocatedClaim[][] {
  let earlierRequest = "";
  return turns.map(({ buyer, reply, facts }) => {
    const claims = facts
      ? checkReply(
          reply,
          buyer,
          { total, pendingRequestId: null, ...facts },
          earlierRequest,
        )
      : [];
    if (extractClaims(buyer, true).length > 0) earlierRequest = buyer;
    const named = extractClaims(reply, true);
    return claims.map((claim) => ({
      ...claim,
      inReply: named.some(
        ({ kind, value, clause }) =>
          kind === claim.kind &&
          value === claim.value &&
          clause === claim.clause,
      ),
    }));
  });
}

if (import.meta.main) {
  const conversations = JSON.parse(await text(process.stdin)) as Conversation[];
  console.log(JSON.stringify(conversations.map(locate)));
}
